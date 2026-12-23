/**
 * Real-DB suite for the trash primitive's ledger + restore/purge lifecycle.
 * Headless: drives the db-parametrized `recordTrashEntry`/`consumeTrashEntry`
 * against a throwaway Postgres (db-test-fixture) with fake registered sources.
 *
 * Run: `./equin test plugins/infra/plugins/trash`
 * (requires the running embedded cluster — `./equin build` first).
 */

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { eq } from "drizzle-orm";
import { type TestDb } from "@plugins/database/plugins/db-test-fixture/server/testing";
import { createMigratedTestDb } from "@plugins/database/plugins/db-test-fixture/plugins/migrated/server/testing";
import { HttpError } from "@plugins/infra/plugins/endpoints/core";
import type { TrashEntry } from "../../core/schemas";
import { consumeTrashEntry } from "./entry-lifecycle";
import { purgeEntries } from "./purge";
import { defineTrashSource } from "./registry";
import { recordTrashEntry } from "./record-entry";
import { _trashEntries } from "./tables";

let t: TestDb;

beforeAll(async () => {
  t = await createMigratedTestDb({ prefix: "trash_test" });
});

afterAll(async () => {
  await t.drop();
});

describe("recordTrashEntry", () => {
  test("inserts one ledger row and returns its id", async () => {
    const entryId = await recordTrashEntry(t.db, {
      sourceId: "test-record",
      rootEntityId: "root-1",
      label: "My page",
    });

    const [row] = await t.db
      .select()
      .from(_trashEntries)
      .where(eq(_trashEntries.id, entryId));
    expect(row).toBeDefined();
    expect(row?.sourceId).toBe("test-record");
    expect(row?.rootEntityId).toBe("root-1");
    expect(row?.label).toBe("My page");
    expect(row?.meta).toEqual({});
    expect(row?.deletedAt).toBeInstanceOf(Date);
  });
});

describe("consumeTrashEntry", () => {
  test("restore path: action sees the entry, then the ledger row is deleted", async () => {
    const restored: TrashEntry[] = [];
    await defineTrashSource({
      id: "test-restore",
      restore: async (entry) => {
        restored.push(entry);
      },
      purge: async () => {
        throw new Error("unexpected purge");
      },
    }).register();

    const entryId = await recordTrashEntry(t.db, {
      sourceId: "test-restore",
      rootEntityId: "root-2",
      label: "Restorable",
      meta: { hint: "kept" },
    });

    const result = await consumeTrashEntry(
      t.db,
      { sourceId: "test-restore", entryId },
      (source, entry) => source.restore(entry),
    );
    expect(result).toEqual({ ok: true });
    expect(restored).toHaveLength(1);
    expect(restored[0]?.rootEntityId).toBe("root-2");
    expect(restored[0]?.meta).toEqual({ hint: "kept" });

    const remaining = await t.db
      .select()
      .from(_trashEntries)
      .where(eq(_trashEntries.id, entryId));
    expect(remaining).toHaveLength(0);
  });

  test("double consume is a typed 404, never a silent no-op", async () => {
    await defineTrashSource({
      id: "test-double",
      restore: async () => {},
      purge: async () => {},
    }).register();

    const entryId = await recordTrashEntry(t.db, {
      sourceId: "test-double",
      rootEntityId: "root-3",
      label: "Once",
    });

    await consumeTrashEntry(
      t.db,
      { sourceId: "test-double", entryId },
      (s, e) => s.restore(e),
    );

    const again = consumeTrashEntry(
      t.db,
      { sourceId: "test-double", entryId },
      (s, e) => s.restore(e),
    );
    await expect(again).rejects.toBeInstanceOf(HttpError);
    await expect(again).rejects.toMatchObject({ status: 404 });
  });

  test("a failing action leaves the entry row in place (retryable)", async () => {
    await defineTrashSource({
      id: "test-fail",
      restore: async () => {
        throw new Error("restore boom");
      },
      purge: async () => {},
    }).register();

    const entryId = await recordTrashEntry(t.db, {
      sourceId: "test-fail",
      rootEntityId: "root-4",
      label: "Sticky",
    });

    await expect(
      consumeTrashEntry(t.db, { sourceId: "test-fail", entryId }, (s, e) =>
        s.restore(e),
      ),
    ).rejects.toMatchObject({ message: "restore boom" });

    const remaining = await t.db
      .select()
      .from(_trashEntries)
      .where(eq(_trashEntries.id, entryId));
    expect(remaining).toHaveLength(1);
  });

  test("unregistered source is a loud config error, not a 404", async () => {
    const failed = consumeTrashEntry(
      t.db,
      { sourceId: "never-registered", entryId: "whatever" },
      (s, e) => s.restore(e),
    );
    await expect(failed).rejects.not.toBeInstanceOf(HttpError);
    await expect(failed).rejects.toThrow(/no trash source registered/);
  });
});

describe("defineTrashSource", () => {
  test("duplicate source id throws at register()", async () => {
    const make = () =>
      defineTrashSource({
        id: "test-dup",
        restore: async () => {},
        purge: async () => {},
      });
    await make().register();
    // `register()` throws synchronously on the duplicate-id Map check; `void`
    // marks the (never-produced) promise as intentionally unawaited.
    expect(() => void make().register()).toThrow(/duplicate trash source/);
  });
});

describe("purgeEntries", () => {
  test("a source that fails does not stop the ones after it, and is still thrown", async () => {
    const purged: string[] = [];
    await defineTrashSource({
      id: "test-purge-fails",
      restore: async () => {},
      purge: async () => {
        throw new Error("damaged");
      },
    }).register();
    await defineTrashSource({
      id: "test-purge-after",
      restore: async () => {},
      purge: async (entries) => {
        purged.push(...entries.map((e) => e.rootEntityId));
      },
    }).register();
    for (const sourceId of ["test-purge-fails", "test-purge-after"]) {
      await recordTrashEntry(t.db, {
        sourceId,
        rootEntityId: `root-${sourceId}`,
        label: sourceId,
      });
    }
    const rows = (await t.db.select().from(_trashEntries)).filter((r) =>
      r.sourceId.startsWith("test-purge-"),
    );
    rows.sort((a) => (a.sourceId === "test-purge-fails" ? -1 : 1));

    await expect(purgeEntries(rows)).rejects.toThrow("damaged");
    expect(purged).toEqual(["root-test-purge-after"]);
  });
});
