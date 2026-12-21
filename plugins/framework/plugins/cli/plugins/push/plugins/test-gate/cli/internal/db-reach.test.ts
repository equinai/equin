import { beforeAll, describe, expect, test } from "bun:test";
import {
  loadRepoSnapshot,
  type RepoSnapshot,
} from "@plugins/framework/plugins/tooling/core";
import { REPO_ROOT } from "@plugins/infra/plugins/paths/plugins/repo-root/core";
import { createMemoryRecordStore } from "@plugins/plugin-meta/plugins/plugin-records/core";
import { overlaySnapshot } from "@plugins/plugin-meta/plugins/plugin-records/core/testing";
import { WORKTREE_DB_MODULE, worktreeDbReach } from "./db-reach";

// Through `pj`, never a bare `plugins/<seg>/…` literal: the repo's
// `plugin-refs-resolve` check resolves every such literal to a real plugin.
const pj = (rel: string): string => `plugins/${rel}`;
const dir = pj("zz-db-reach-fixture");

let real: RepoSnapshot;
beforeAll(async () => {
  real = await loadRepoSnapshot(REPO_ROOT);
});

/**
 * The real checkout with the fixture's files laid over it, and the `db`
 * module replaced by a leaf, so the walk stays inside the fixture.
 */
function fixture(): RepoSnapshot {
  return overlaySnapshot(real, {
    [WORKTREE_DB_MODULE]: "export const db = 1;\n",
    [`${dir}/plain.ts`]: "export const x = 1;\n",
    [`${dir}/uses-db.ts`]:
      'export { db } from "../database/server/internal/driver";\n',
    [`${dir}/static.test.ts`]: 'import { x } from "./plain";\nvoid x;\n',
    [`${dir}/dynamic.test.ts`]:
      'const m = await import("./uses-db");\nvoid m;\n',
  });
}

describe("worktreeDbReach", () => {
  test("a run whose files never load `db` needs no database", async () => {
    const r = await worktreeDbReach(fixture(), createMemoryRecordStore(), [
      `${dir}/static.test.ts`,
    ]);
    expect(r).toEqual({ kind: "none" });
  });

  test("a dynamic import reaching `db` counts, with its chain", async () => {
    const r = await worktreeDbReach(fixture(), createMemoryRecordStore(), [
      `${dir}/static.test.ts`,
      `${dir}/dynamic.test.ts`,
    ]);
    expect(r).toEqual({
      kind: "reaches",
      chain: [
        `${dir}/dynamic.test.ts`,
        `${dir}/uses-db.ts`,
        WORKTREE_DB_MODULE,
      ],
    });
  });

  test("throws when the `db` module is gone, never reading every run as database-free", async () => {
    const snap = fixture();
    const without: RepoSnapshot = {
      ...snap,
      has: (p) => p !== WORKTREE_DB_MODULE && snap.has(p),
    };
    await expect(
      worktreeDbReach(without, createMemoryRecordStore(), [
        `${dir}/static.test.ts`,
      ]),
    ).rejects.toThrow(/WORKTREE_DB_MODULE/);
  });
});
