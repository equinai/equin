/**
 * Image records against a real Postgres (db-test-fixture, seeded with the
 * REAL migration chain): the budget reservation, the origin rule, the one
 * claim, the settles (each only from the states it names) and attach.
 *
 * Run: `./equin test plugins/media/plugins/image-gen/plugins/images`
 */

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { sql } from "drizzle-orm";
import { type TestDb } from "@plugins/database/plugins/db-test-fixture/server/testing";
import { createMigratedTestDb } from "@plugins/database/plugins/db-test-fixture/plugins/migrated/server/testing";
import {
  ImageProviderIdSchema,
  imageModelId,
  type GenerationSettings,
  type ImageModel,
} from "@plugins/media/plugins/image-gen/plugins/providers/core";
import {
  attachConversation,
  claimRequest,
  ImageBudgetExceededError,
  monthSpendUsd,
  recordLateCost,
  requestById,
  requestImages,
  reserveAndInsert,
  settleBatch,
  settleFailed,
  storeTicket,
  type RequestInsert,
  type VariantInsert,
} from "./store";
import { IMAGE_REQUEST_SUBJECT_KIND } from "../../core";

const provider = ImageProviderIdSchema.parse("test");
const model: ImageModel = {
  key: "m",
  label: "M",
  family: "Test",
  mark: { emoji: "🧪", short: "1" },
  description: "",
  sizes: {
    "1:1": { width: 64, height: 64 },
    "3:2": { width: 96, height: 64 },
    "2:3": { width: 64, height: 96 },
  },
  pricing: {
    kind: "flat",
    usdPerImage: 1,
  },
  maxCount: 4,
  maxReferences: 0,
  transparency: false,
  id: imageModelId(provider, "m"),
  provider,
};
const settings: GenerationSettings = {
  size: "3:2",
  quality: null,
  count: 2,
  transparent: false,
};
const NOW = new Date("2026-12-08T10:00:00Z");

/** A one-variant insert: the variant's fields beside the send's. */
type OneInsert = Omit<RequestInsert, "variants"> & VariantInsert;

function insert(over: Partial<OneInsert> = {}): RequestInsert {
  const {
    model: m,
    settings: s,
    estimatedUsd,
    ...rest
  } = {
    prompt: "a fox",
    model,
    settings,
    references: [],
    origin: "studio" as const,
    conversationId: null,
    estimatedUsd: 2,
    budgetUsd: 20,
    now: NOW,
    ...over,
  };
  return { ...rest, variants: [{ model: m, settings: s, estimatedUsd }] };
}

/** Inserts one request (no comparison) and answers it with the origin. */
const reserve = async (over: Partial<OneInsert> = {}) => {
  const inserted = await t.db.transaction((tx) =>
    reserveAndInsert(tx, insert(over)),
  );
  expect(inserted.comparisonId).toBeNull();
  const [only] = inserted.requests;
  if (only === undefined) throw new Error("unreachable: one variant inserted");
  return { ...only, origin: inserted.origin };
};

let t: TestDb;

beforeAll(async () => {
  t = await createMigratedTestDb({ prefix: "image_gen_store" });
});

afterAll(async () => {
  await t.drop();
});

beforeEach(async () => {
  // Images cascade from their request.
  await t.db.execute(sql.raw("DELETE FROM image_gen_requests"));
});

describe("reserveAndInsert", () => {
  test("inserts a queued request with count pending images at the preset's pixels", async () => {
    const { requestId, imageIds, origin } = await reserve();
    expect(origin).toBe("studio");
    expect(imageIds).toHaveLength(2);
    const images = await requestImages(t.db, requestId);
    expect(images.map((i) => i.id)).toEqual(imageIds);
    expect(images.map((i) => i.index)).toEqual([0, 1]);
    for (const image of images) {
      expect(image.state).toBe("pending");
      expect([image.width, image.height]).toEqual([96, 64]);
      expect(image.prompt).toBe("a fox");
      expect(image.model).toBe(model.id);
    }
  });

  test("several variants are one comparison: each its own request, indexed in order, copied onto its images", async () => {
    const quality: GenerationSettings = { ...settings, size: "1:1" };
    const inserted = await t.db.transaction((tx) =>
      reserveAndInsert(tx, {
        ...insert(),
        variants: [
          { model, settings, estimatedUsd: 2 },
          { model, settings: quality, estimatedUsd: 3 },
        ],
      }),
    );
    expect(inserted.comparisonId).toMatch(/^igc-/);
    expect(inserted.requests).toHaveLength(2);
    for (const [k, r] of inserted.requests.entries()) {
      const row = await requestById(t.db, r.requestId);
      expect(row?.comparisonId).toBe(inserted.comparisonId);
      expect(row?.comparisonIndex).toBe(k);
      const images = await requestImages(t.db, r.requestId);
      expect(images.map((i) => i.id)).toEqual(r.imageIds);
      for (const i of images) {
        expect(i.comparisonId).toBe(inserted.comparisonId);
        expect(i.comparisonIndex).toBe(k);
      }
    }
    const second = await requestImages(t.db, inserted.requests[1]!.requestId);
    expect([second[0]!.width, second[0]!.height]).toEqual([64, 64]);
    expect(await monthSpendUsd(t.db, "2026-12")).toBe(5);
  });

  test("a comparison reserves its whole estimate at once: one that does not fit makes none of its requests", async () => {
    await reserve({ estimatedUsd: 15 });
    const over = t.db.transaction((tx) =>
      reserveAndInsert(tx, {
        ...insert(),
        variants: [
          { model, settings, estimatedUsd: 3 },
          { model, settings, estimatedUsd: 3 },
        ],
      }),
    );
    await expect(over).rejects.toBeInstanceOf(ImageBudgetExceededError);
    await over.catch((err: unknown) => {
      if (!(err instanceof ImageBudgetExceededError)) throw err;
      expect(err.estimateUsd).toBe(6);
    });
    expect(await monthSpendUsd(t.db, "2026-12")).toBe(15);
  });

  test("a plain request has no comparison", async () => {
    const { requestId } = await reserve();
    const row = await requestById(t.db, requestId);
    expect(row?.comparisonId).toBeNull();
    expect(row?.comparisonIndex).toBeNull();
  });

  test("refuses a request that would take the month past its budget, counting unsettled estimates", async () => {
    await reserve({ estimatedUsd: 15 });
    expect(await monthSpendUsd(t.db, "2026-12")).toBe(15);
    await expect(reserve({ estimatedUsd: 6 })).rejects.toBeInstanceOf(
      ImageBudgetExceededError,
    );
    await reserve({ estimatedUsd: 5 });
    expect(await monthSpendUsd(t.db, "2026-12")).toBe(20);
  });

  test("another month's spend does not count", async () => {
    await reserve({ estimatedUsd: 19, now: new Date("2026-11-30T23:59:00Z") });
    expect(await monthSpendUsd(t.db, "2026-12")).toBe(0);
    await reserve({ estimatedUsd: 19 });
  });

  test("a tool call is studio iff its conversation already holds a studio request", async () => {
    const lone = await reserve({ origin: null, conversationId: "conv-a" });
    expect(lone.origin).toBe("agent");
    await reserve({ origin: "studio", conversationId: "conv-b" });
    const inStudio = await reserve({ origin: null, conversationId: "conv-b" });
    expect(inStudio.origin).toBe("studio");
    const none = await reserve({ origin: null, conversationId: null });
    expect(none.origin).toBe("agent");
  });
});

test("a tool call from a thread launched about an image request is studio", async () => {
  // A task about an image request (an agent's — the thread cannot hold it,
  // D6), its attempt and its conversation; and an ordinary task beside it.
  await t.db.execute(
    sql.raw(`
      INSERT INTO tasks (id, cluster_id, title, title_auto, rank, mandate_ref, author_kind) VALUES
        ('task-img-thread', 'task-img-thread', 'thread', false, 'a1', 'interactive', 'human'),
        ('task-img-other', 'task-img-other', 'other', false, 'a2', 'interactive', 'human');
      INSERT INTO attempts (id, task_id, worktree_path) VALUES
        ('att-img-thread', 'task-img-thread', '/tmp/att-img-thread'),
        ('att-img-other', 'task-img-other', '/tmp/att-img-other');
      INSERT INTO conversations (id, attempt_id, title, status, model, launch_cause) VALUES
        ('conv-img-thread', 'att-img-thread', 't', 'working', 'sonnet', 'direct'),
        ('conv-img-other', 'att-img-other', 'o', 'working', 'sonnet', 'direct');
      INSERT INTO tasks_ext_subject (parent_id, subject_kind, subject_id) VALUES
        ('task-img-thread', '${IMAGE_REQUEST_SUBJECT_KIND}', 'igr-1'),
        ('task-img-other', 'build-run', 'run-1');
    `),
  );
  try {
    const thread = await reserve({
      origin: null,
      conversationId: "conv-img-thread",
    });
    expect(thread.origin).toBe("studio");
    const other = await reserve({
      origin: null,
      conversationId: "conv-img-other",
    });
    expect(other.origin).toBe("agent");
  } finally {
    await t.db.execute(
      sql.raw(
        "DELETE FROM image_gen_requests; DELETE FROM tasks WHERE id IN ('task-img-thread', 'task-img-other')",
      ),
    );
  }
});

describe("claim and settle", () => {
  test("a request is claimed once", async () => {
    const { requestId } = await reserve();
    expect((await claimRequest(t.db, requestId, NOW))?.state).toBe("running");
    expect(await claimRequest(t.db, requestId, NOW)).toBeNull();
  });

  test("settleBatch readies every image and records the reported cost; the spend follows it", async () => {
    const { requestId, imageIds } = await reserve();
    await claimRequest(t.db, requestId, NOW);
    const settled = await t.db.transaction((tx) =>
      settleBatch(tx, requestId, {
        ready: imageIds.map((id, n) => ({
          id,
          attachmentId: `00000000-0000-4000-8000-00000000000${n}`,
          revisedPrompt: n === 0 ? "a red fox" : null,
          seed: 7,
          providerState: null,
        })),
        failed: [],
        costUsd: 0.5,
        durationMs: 1234,
        now: NOW,
      }),
    );
    expect(settled?.state).toBe("done");
    expect(settled?.costUsd).toBe(0.5);
    expect(settled?.durationMs).toBe(1234);
    const images = await requestImages(t.db, requestId);
    expect(images.map((i) => i.state)).toEqual(["ready", "ready"]);
    expect(images.map((i) => i.costUsd)).toEqual([0.25, 0.25]);
    expect(images[0]?.revisedPrompt).toBe("a red fox");
    expect(await monthSpendUsd(t.db, "2026-12")).toBe(0.5);
  });

  test("a partial batch: the made image ready, the other failed with its own error, the request done, every attempt's cost booked", async () => {
    const { requestId, imageIds } = await reserve();
    await claimRequest(t.db, requestId, NOW);
    const [made, lost] = imageIds;
    if (made === undefined || lost === undefined)
      throw new Error("expected two images");
    const settled = await t.db.transaction((tx) =>
      settleBatch(tx, requestId, {
        ready: [
          {
            id: made,
            attachmentId: "00000000-0000-4000-8000-000000000001",
            revisedPrompt: null,
            seed: null,
            providerState: null,
          },
        ],
        failed: [
          { id: lost, error: { kind: "content-rejected", message: "blocked" } },
        ],
        costUsd: 0.8,
        durationMs: 10,
        now: NOW,
      }),
    );
    expect(settled?.state).toBe("done");
    expect(settled?.error).toBeNull();
    const images = await requestImages(t.db, requestId);
    expect(images.map((i) => i.state)).toEqual(["ready", "failed"]);
    expect(images[1]?.error).toEqual({
      kind: "content-rejected",
      message: "blocked",
    });
    // The made image carries what the batch billed; the failed one no share.
    expect(images.map((i) => i.costUsd)).toEqual([0.8, null]);
    expect(await monthSpendUsd(t.db, "2026-12")).toBe(0.8);
  });

  test("a batch that made nothing fails the request with its first image's error, its billed cost booked", async () => {
    const { requestId, imageIds } = await reserve();
    await claimRequest(t.db, requestId, NOW);
    const settled = await t.db.transaction((tx) =>
      settleBatch(tx, requestId, {
        ready: [],
        failed: imageIds.map((id) => ({
          id,
          error: {
            kind: "provider-failed" as const,
            message: "429",
            retryable: true,
          },
        })),
        costUsd: 0.1,
        durationMs: 10,
        now: NOW,
      }),
    );
    expect(settled?.state).toBe("failed");
    expect(settled?.error).toEqual({
      kind: "provider-failed",
      message: "429",
      retryable: true,
    });
    expect(await monthSpendUsd(t.db, "2026-12")).toBe(0.1);
  });

  test("settleBatch does nothing once the deadline failed the request", async () => {
    const { requestId, imageIds } = await reserve();
    await claimRequest(t.db, requestId, NOW);
    const moved = await t.db.transaction((tx) =>
      settleFailed(
        tx,
        requestId,
        { kind: "interrupted" },
        { queued: 0, running: null },
        {
          durationMs: null,
          now: NOW,
        },
      ),
    );
    expect(moved).toBe(true);
    const settled = await t.db.transaction((tx) =>
      settleBatch(tx, requestId, {
        ready: imageIds.map((id) => ({
          id,
          attachmentId: "00000000-0000-4000-8000-000000000000",
          revisedPrompt: null,
          seed: null,
          providerState: null,
        })),
        failed: [],
        costUsd: 0.5,
        durationMs: 1,
        now: NOW,
      }),
    );
    expect(settled).toBeNull();
    const images = await requestImages(t.db, requestId);
    expect(images.map((i) => i.state)).toEqual(["failed", "failed"]);
    // Failed while running: the provider may have charged, so the spend
    // keeps the estimate ...
    expect(await monthSpendUsd(t.db, "2026-12")).toBe(2);
    // ... until the run that lost the race books what the provider billed,
    // once: a recorded cost is kept.
    await recordLateCost(t.db, requestId, 0.5);
    expect(await monthSpendUsd(t.db, "2026-12")).toBe(0.5);
    await recordLateCost(t.db, requestId, 0.9);
    expect(await monthSpendUsd(t.db, "2026-12")).toBe(0.5);
  });

  test("a failure records the cost its from-state names: known 0 spends nothing, unknown keeps the estimate", async () => {
    const queued = await reserve({ estimatedUsd: 3 });
    const refused = await reserve({ estimatedUsd: 4 });
    await claimRequest(t.db, refused.requestId, NOW);
    const charged = await reserve({ estimatedUsd: 5 });
    await claimRequest(t.db, charged.requestId, NOW);
    const fail = (id: string, from: Parameters<typeof settleFailed>[3]) =>
      t.db.transaction((tx) =>
        settleFailed(tx, id, { kind: "interrupted" }, from, {
          durationMs: null,
          now: NOW,
        }),
      );
    // Expired before it ran: never charged.
    expect(await fail(queued.requestId, { queued: 0, running: null })).toBe(
      true,
    );
    // The provider refused: nothing charged.
    expect(await fail(refused.requestId, { running: 0 })).toBe(true);
    // A failure after the provider answered, with its reported cost.
    expect(await fail(charged.requestId, { running: 1.25 })).toBe(true);
    expect(await monthSpendUsd(t.db, "2026-12")).toBe(1.25);
  });

  test("two reservations racing for the last of the budget: exactly one fits", async () => {
    await reserve({ estimatedUsd: 15 });
    const results = await Promise.allSettled([
      reserve({ estimatedUsd: 4 }),
      reserve({ estimatedUsd: 4 }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const refused = results.find((r) => r.status === "rejected");
    expect(
      refused?.status === "rejected" &&
        refused.reason instanceof ImageBudgetExceededError,
    ).toBe(true);
    expect(await monthSpendUsd(t.db, "2026-12")).toBe(19);
  });

  test("settleFailed moves only from the states it names", async () => {
    const { requestId } = await reserve();
    const fromRunning = await t.db.transaction((tx) =>
      settleFailed(
        tx,
        requestId,
        { kind: "interrupted" },
        { running: null },
        {
          durationMs: null,
          now: NOW,
        },
      ),
    );
    expect(fromRunning).toBe(false);
    expect((await requestImages(t.db, requestId))[0]?.state).toBe("pending");
  });
});

describe("handoff ticket", () => {
  const ticket = { taskUUID: "t-1", checks: 0, sinceMs: 1 };
  test("stored only on a running request, and cleared by its settle", async () => {
    const { requestId, imageIds } = await reserve();
    expect(await storeTicket(t.db, requestId, ticket)).toBe(false);
    await claimRequest(t.db, requestId, NOW);
    expect(await storeTicket(t.db, requestId, ticket)).toBe(true);
    expect((await requestById(t.db, requestId))?.ticket).toEqual(ticket);
    await t.db.transaction((tx) =>
      settleBatch(tx, requestId, {
        ready: [],
        failed: imageIds.map((id) => ({
          id,
          error: { kind: "interrupted" as const },
        })),
        costUsd: null,
        durationMs: 1,
        now: NOW,
      }),
    );
    const settled = await requestById(t.db, requestId);
    expect([settled?.state, settled?.ticket]).toEqual(["failed", null]);
    expect(await storeTicket(t.db, requestId, ticket)).toBe(false);
  });

  test("the deadline's failure clears a ticket too", async () => {
    const { requestId } = await reserve();
    await claimRequest(t.db, requestId, NOW);
    await storeTicket(t.db, requestId, ticket);
    await t.db.transaction((tx) =>
      settleFailed(
        tx,
        requestId,
        { kind: "interrupted" },
        { queued: 0, running: null },
        { durationMs: null, now: NOW },
      ),
    );
    expect((await requestById(t.db, requestId))?.ticket).toBeNull();
  });

  test("requestById answers null for an unknown request", async () => {
    expect(await requestById(t.db, "igr-1796000000-aaaaaa")).toBeNull();
  });
});

describe("attachConversation", () => {
  test("gives a request and its images a conversation, once", async () => {
    const { requestId } = await reserve();
    const first = await t.db.transaction((tx) =>
      attachConversation(tx, requestId, "conv-a"),
    );
    expect(first.kind).toBe("attached");
    const again = await t.db.transaction((tx) =>
      attachConversation(tx, requestId, "conv-a"),
    );
    expect(again.kind).toBe("attached");
    const other = await t.db.transaction((tx) =>
      attachConversation(tx, requestId, "conv-b"),
    );
    expect(other).toEqual({ kind: "taken", by: "conv-a" });
    const images = await requestImages(t.db, requestId);
    expect(images.map((i) => i.conversationId)).toEqual(["conv-a", "conv-a"]);
  });

  test("answers missing for an unknown request", async () => {
    const r = await t.db.transaction((tx) =>
      attachConversation(tx, "igr-1796768590-zzzzzz", "conv-a"),
    );
    expect(r.kind).toBe("missing");
  });
});
