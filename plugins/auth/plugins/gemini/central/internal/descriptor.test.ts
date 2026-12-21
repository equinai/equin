import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { GEMINI_MODELS_URL } from "../../core";
import { verifyGeminiKey } from "./descriptor";

/** An AI Studio auth key, the only kind it makes since 2026-05-28. */
const AUTH_KEY = "AQ.Ab8RN6Kq3xT-fake_auth-key";
/** A classic Google API key. */
const CLASSIC_KEY = `AIza${"k".repeat(35)}`;

let fetchSpy: ReturnType<typeof spyOn<typeof globalThis, "fetch">> | null =
  null;

/** Every call's URL and key header, read after the call (an expect thrown
 * inside the mock would surface as "could not reach Google"). */
function answer(
  status: number,
  body: unknown,
): { url: string; key: string | null }[] {
  const calls: { url: string; key: string | null }[] = [];
  fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (
    url: string | URL | Request,
    init?: RequestInit,
  ) => {
    calls.push({
      url: String(url),
      key: new Headers(init?.headers).get("x-goog-api-key"),
    });
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch);
  return calls;
}

afterEach(() => {
  fetchSpy?.mockRestore();
  fetchSpy = null;
});

describe("verifyGeminiKey", () => {
  test.each([
    ["an auth key (AQ.…)", AUTH_KEY],
    ["a classic key (AIza…)", CLASSIC_KEY],
  ])(
    "accepts %s once the model list answers it, sent as is in x-goog-api-key",
    async (_label, key) => {
      const sent = answer(200, { models: [] });
      expect(await verifyGeminiKey(key)).toEqual({
        accountId: "primary",
        displayName: "Gemini API key",
      });
      expect(sent).toEqual([{ url: GEMINI_MODELS_URL, key }]);
    },
  );

  test("a key Google refuses is refused in Google's words", async () => {
    answer(400, {
      error: {
        code: 400,
        message: "API key not valid. Please pass a valid API key.",
        status: "INVALID_ARGUMENT",
        details: [
          {
            "@type": "type.googleapis.com/google.rpc.ErrorInfo",
            reason: "API_KEY_INVALID",
          },
        ],
      },
    });
    await expect(verifyGeminiKey(AUTH_KEY)).rejects.toThrow(
      /HTTP 400, API_KEY_INVALID\): API key not valid/,
    );
  });

  test("an unreachable Google is not a verdict on the key", async () => {
    fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch);
    await expect(verifyGeminiKey(AUTH_KEY)).rejects.toThrow(
      /Could not reach Google/,
    );
  });
});
