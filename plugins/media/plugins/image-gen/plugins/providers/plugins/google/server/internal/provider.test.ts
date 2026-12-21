import { UnreachableError } from "@plugins/packages/plugins/unreachable/core";
import { describe, expect, test } from "bun:test";
import {
  ImageModelSpecSchema,
  type ImageModel,
} from "@plugins/media/plugins/image-gen/plugins/providers/core";
import type { ProviderRequest } from "@plugins/media/plugins/image-gen/plugins/providers/server";
import { GOOGLE_IMAGE_MODELS } from "./models";
import { generateBatch, googleImageProvider } from "./provider";

/**
 * An AI Studio auth key (`AQ.…`, the only kind it makes since 2026-05-28): sent
 * as is in the same header an `AIza…` key is.
 */
const KEY = "AQ.Ab8RN6Kq3xT-fake_auth-key";

const NB3 = GOOGLE_IMAGE_MODELS[0]!;
/** The model as the registry derives it (its id `<provider>/<key>`). */
const model = {
  ...NB3.spec,
  id: `google/${NB3.spec.key}`,
  provider: "google",
} as ImageModel;

/** A PNG's signature and IHDR chunk: all readImageSize reads. */
function pngHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12); // "IHDR"
  view.setUint32(16, width);
  view.setUint32(20, height);
  bytes.set([8, 6, 0, 0, 0], 24);
  return bytes;
}

function request(count: number, continueFrom: unknown = null): ProviderRequest {
  return {
    model,
    prompt: "p",
    settings: { size: "1:1", quality: null, count, transparent: false },
    references: [],
    continueFrom,
  };
}

function ok(id: string): Response {
  return new Response(
    JSON.stringify({
      id,
      status: "completed",
      steps: [
        {
          type: "model_output",
          content: [
            {
              type: "image",
              mime_type: "image/png",
              data: Buffer.from(pngHeader(1024, 1024)).toString("base64"),
            },
          ],
        },
      ],
      usage: {
        total_input_tokens: 0,
        total_output_tokens: 1120,
        output_tokens_by_modality: [{ modality: "image", tokens: 1120 }],
      },
    }),
    { status: 200 },
  );
}

/** A fetch that never answers until its signal aborts — as fetch does. */
function hanging(_url: string, init: RequestInit): Promise<Response> {
  return new Promise((_resolve, reject) => {
    init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
  });
}

describe("generateBatch", () => {
  test("count images are count interactions, each sending the key and continuing the same earlier one; costs add up", async () => {
    const bodies: Record<string, unknown>[] = [];
    let n = 0;
    const fetchImpl = async (_url: string, init: RequestInit) => {
      expect(new Headers(init.headers).get("x-goog-api-key")).toBe(KEY);
      bodies.push(JSON.parse(String(init.body)));
      return ok(`v1_${n++}`);
    };
    const result = await generateBatch(
      KEY,
      request(3, { interactionId: "v1_prev", model: "gemini-nano-banana-3" }),
      new AbortController().signal,
      { fetchImpl, deadlineMs: 60_000 },
    );
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    expect(
      result.slots.map((s) => (s.ok ? s.image.providerState : s.error)),
    ).toEqual(
      ["v1_0", "v1_1", "v1_2"].map((interactionId) => ({
        interactionId,
        model: "gemini-nano-banana-3",
      })),
    );
    expect(bodies.every((b) => b.previous_interaction_id === "v1_prev")).toBe(
      true,
    );
    expect(result.costUsd).toBeCloseTo(3 * 0.0336, 9);
  });

  test("every image is let to settle; a failure partway keeps the images the others made, and every call's cost", async () => {
    let calls = 0;
    const fetchImpl = async () => {
      calls++;
      if (calls === 2) {
        return new Response(
          JSON.stringify({
            error: { code: "image_safety", message: "blocked" },
          }),
          { status: 400 },
        );
      }
      return ok(`v1_${calls}`);
    };
    const result = await generateBatch(
      KEY,
      request(3),
      new AbortController().signal,
      { fetchImpl, deadlineMs: 60_000 },
    );
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    expect(result.slots.map((s) => s.ok)).toEqual([true, false, true]);
    expect(result.slots[1]).toEqual({
      ok: false,
      error: { kind: "content-rejected", message: "blocked" },
    });
    // The refused call billed nothing; the two made images did.
    expect(result.costUsd).toBeCloseTo(2 * 0.0336, 9);
    expect(calls).toBe(3);
  });

  test("a batch that made no image is its first failure, with what the calls billed", async () => {
    const fetchImpl = async () =>
      new Response(
        JSON.stringify({ error: { code: "image_safety", message: "blocked" } }),
        { status: 400 },
      );
    const result = await generateBatch(
      KEY,
      request(2),
      new AbortController().signal,
      { fetchImpl, deadlineMs: 60_000 },
    );
    expect(result).toEqual({
      ok: false,
      error: { kind: "content-rejected", message: "blocked" },
      costUsd: 0,
    });
  });

  test("an interaction that ran and made no image bills its usage", async () => {
    let calls = 0;
    const fetchImpl = async () => {
      calls++;
      if (calls === 1) return ok("v1_0");
      return new Response(
        JSON.stringify({
          id: "v1_1",
          status: "completed",
          steps: [
            {
              type: "model_output",
              content: [{ type: "text", text: "I can't draw that." }],
            },
          ],
          usage: {
            total_input_tokens: 0,
            total_output_tokens: 1120,
            output_tokens_by_modality: [{ modality: "image", tokens: 1120 }],
          },
        }),
        { status: 200 },
      );
    };
    const result = await generateBatch(
      KEY,
      request(2),
      new AbortController().signal,
      { fetchImpl, deadlineMs: 60_000 },
    );
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    expect(result.slots.map((s) => s.ok)).toEqual([true, false]);
    expect(result.costUsd).toBeCloseTo(2 * 0.0336, 9);
  });

  test("an image past its deadline is a retryable failure", async () => {
    const result = await generateBatch(
      KEY,
      request(1),
      new AbortController().signal,
      {
        fetchImpl: hanging,
        deadlineMs: 20,
      },
    );
    expect(result).toEqual({
      ok: false,
      error: {
        kind: "provider-failed",
        message: "Google made no image within 0.02 s",
        retryable: true,
      },
      // Google may still have made and billed it: unknown.
      costUsd: null,
    });
  });

  test("a network failure is a retryable provider failure", async () => {
    const fetchImpl = async () => {
      throw new TypeError("fetch failed");
    };
    const result = await generateBatch(
      KEY,
      request(1),
      new AbortController().signal,
      { fetchImpl, deadlineMs: 60_000 },
    );
    expect(result).toEqual({
      ok: false,
      error: {
        kind: "provider-failed",
        message: "Could not reach Google's Gemini API: fetch failed",
        retryable: true,
      },
      costUsd: null,
    });
  });

  test("Google never reached (the client's UnreachableError) is a retryable provider failure", async () => {
    const fetchImpl = async () => {
      throw new UnreachableError({
        host: "generativelanguage.googleapis.com",
        code: "ENOTFOUND",
        at: 0,
        cause: null,
      });
    };
    const result = await generateBatch(
      KEY,
      request(1),
      new AbortController().signal,
      { fetchImpl, deadlineMs: 60_000 },
    );
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.kind).toBe("provider-failed");
  });

  test("the caller's abort is rethrown, not reported as Google's failure", async () => {
    const caller = new AbortController();
    const pending = generateBatch(KEY, request(2), caller.signal, {
      fetchImpl: hanging,
      deadlineMs: 60_000,
    });
    caller.abort(new Error("caller gave up"));
    await expect(pending).rejects.toThrow("caller gave up");
  });
});

describe("googleImageProvider", () => {
  test("every model is a valid spec the contract accepts, its sizes Google's 1K pixels", () => {
    for (const spec of googleImageProvider.models)
      ImageModelSpecSchema.parse(spec);
    expect(
      googleImageProvider.models.map(
        (m) => `${googleImageProvider.id}/${m.key}`,
      ),
    ).toEqual(["google/gemini-nano-banana-3", "google/gemini-3-pro-image"]);
  });
});
