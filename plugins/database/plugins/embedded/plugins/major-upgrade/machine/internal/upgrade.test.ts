/**
 * The upgrader end to end, on THROWAWAY clusters: a scratch `postgres/` dir,
 * its own socket dir and port, never the machine's cluster.
 *
 * The binaries are the ones main declares for an upgrade — the previous
 * major's (`postgres-binaries-previous`, `pg-client-previous`) on the old side,
 * the current ones (`postgres-binaries`, `@equin/pg-client`) on the new — so
 * the resolution, the assembled bin dirs and the real `pg_upgrade --swap` all
 * run. Until the 19 bump both sides are PostgreSQL 18 (pg_upgrade runs a same-
 * major upgrade too), so the new side is NAMED 19 here: the window then builds
 * `data-pg19` holding an 18 cluster, which only this test's control reads
 * (it starts whatever the pointer names, by the pointer's name). Production
 * reads the dir's `PG_VERSION` (`resolveClusterDir`) and its binaries' major,
 * which `resolveDeclaredSides` checks.
 *
 * The control stands in for the gateway: it records the holds and starts the
 * cluster the pointer names when the services are released, like the start
 * script would.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { z } from "zod";
import type { Client } from "pg";
import { existsSync } from "@plugins/packages/plugins/timed-fs/core";
import { insideOsSandbox } from "@plugins/packages/plugins/os-sandbox/core";
import { execContextForTests } from "@plugins/infra/plugins/jobs/plugins/supervised-job/core/testing";
import { ensureDep } from "@plugins/infra/plugins/deps/deps";
import { packageCopyDir } from "@plugins/infra/plugins/deps/plugins/package-copy/deps";
import {
  postgresBinaries,
  postgresBinariesPrevious,
} from "@plugins/database/plugins/embedded/plugins/binaries/deps";
import { pgClientPrevious } from "@plugins/database/plugins/client-tools/plugins/binaries/deps";
import { pgClientBin } from "@plugins/database/plugins/client-tools/server";
import {
  ensureSymlinks,
  writeClusterPointer,
} from "@plugins/database/plugins/embedded/server";
import { buildConnectionString } from "@plugins/database/core";
import { createDbClient } from "@plugins/database/plugins/connection/server";
import { queryRows } from "@plugins/database/plugins/sql-rows/core";
import {
  OLD_DIR_RETENTION_MS,
  type PgMajorUpgradeFailed,
  type UpgradeStep,
} from "../../core";
import type { UpgradeSide } from "./binaries";
import type { ClusterControl } from "./control";
import { declaredFixups } from "./fixups";
import {
  pointerMajor,
  readFailureMark,
  readStatus,
  upgradePaths,
  writeStatus,
} from "./files";
import {
  revertUpgrade,
  runUpgrade,
  retryUpgrade,
  sweepRetainedDirs,
  type UpgradeOptions,
} from "./upgrade";

// `initdb` needs System V shared memory, which the Agent Bash sandbox refuses
// and no setting of it opens. `./equin push` runs this suite outside.
const sandboxed = insideOsSandbox();

const USER = "upgrade_test";
const PORT = 54_000 + (process.pid % 1000);
const DATABASES = ["app_one", "app_two"];

let root: string;
let pgDir: string;
let socketDir: string;
let from: UpgradeSide;
let to: UpgradeSide;
const calls: string[] = [];
const reports: PgMajorUpgradeFailed[] = [];
let servicesHeld = false;

function bin(side: UpgradeSide, tool: string): string {
  return join(side.serverBin, tool);
}

function run(argv: string[]): void {
  const r = spawnSync(argv[0]!, argv.slice(1), { encoding: "utf8" });
  if (r.status !== 0)
    throw new Error(`${argv.join(" ")}: ${r.stdout}${r.stderr}`);
}

function sideFor(major: number): UpgradeSide {
  return major === from.major ? from : to;
}

function startCluster(major: number): void {
  const dataDir = join(pgDir, `data-pg${major}`);
  if (existsSync(join(dataDir, "postmaster.pid"))) return;
  run([
    bin(sideFor(major), "pg_ctl"),
    "start",
    "-D",
    dataDir,
    "-l",
    join(root, `pg${major}.log`),
    "-o",
    `-k ${socketDir} -p ${PORT} -c listen_addresses=''`,
    "-w",
    "-t",
    "30",
  ]);
}

function stopAny(): void {
  for (const major of [from.major, to.major]) {
    const dataDir = join(pgDir, `data-pg${major}`);
    if (existsSync(join(dataDir, "postmaster.pid"))) {
      run([
        bin(sideFor(major), "pg_ctl"),
        "stop",
        "-D",
        dataDir,
        "-m",
        "immediate",
        "-w",
      ]);
    }
  }
}

const control: ClusterControl = {
  async holdBackends(reason, onHeld) {
    calls.push(`hold-backends: ${reason}`);
    await onHeld("fake-backend");
  },
  async restartBackends(names) {
    calls.push(`restart-backends: ${names.join(",")}`);
  },
  async holdServices(reason) {
    calls.push(`hold-services: ${reason}`);
    servicesHeld = true;
  },
  async releaseServices() {
    calls.push("release-services");
    if (!servicesHeld) return;
    servicesHeld = false;
    const major = await pointerMajor(pgDir);
    startCluster(major!);
  },
};

async function options(failAt?: UpgradeStep): Promise<UpgradeOptions> {
  return {
    host: {
      pgDir,
      socketDir,
      port: PORT,
      user: USER,
      control,
      fixups: await declaredFixups(),
      say: () => {},
      fileReport: async (r) => {
        reports.push(r);
      },
      failAt,
    },
    resolveSides: async () => ({ kind: "ok", from, to }),
    declaredMajor: to.major,
  };
}

async function withDb<T>(
  database: string,
  fn: (c: Client) => Promise<T>,
): Promise<T> {
  const client = createDbClient({
    name: "major-upgrade",
    connectionString: buildConnectionString(
      { host: socketDir, port: PORT, user: USER },
      database,
    ),
  });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

async function documents(
  database: string,
): Promise<Array<{ title: string; tsv: string }>> {
  return withDb(database, (c) =>
    queryRows(c, {
      sql: "SELECT title, tsv::text AS tsv FROM search_documents ORDER BY title",
      row: z.object({ title: z.string(), tsv: z.string() }),
    }),
  );
}

beforeAll(async () => {
  if (sandboxed) return;
  const exec = execContextForTests();
  const native = (ready: Parameters<typeof packageCopyDir>[0]) =>
    join(packageCopyDir(ready), "native", "bin");
  from = {
    major: 18,
    serverBin: native(await ensureDep(postgresBinariesPrevious, exec)),
    clientBin: native(await ensureDep(pgClientPrevious, exec)),
  };
  to = {
    major: 19,
    serverBin: native(await ensureDep(postgresBinaries, exec)),
    clientBin: dirname(await pgClientBin("pg_upgrade")),
  };
  await ensureSymlinks(from.serverBin);
  await ensureSymlinks(to.serverBin);
  // Short: socket paths must fit a sockaddr_un.
  root = await mkdtemp(join(tmpdir(), "pgu-"));
  pgDir = join(root, "postgres");
  socketDir = join(root, "s");
  run(["mkdir", "-p", pgDir, socketDir]);
  const old = join(pgDir, "data-pg18");
  run([
    bin(from, "initdb"),
    "-D",
    old,
    "-U",
    USER,
    "-A",
    "trust",
    "--no-locale",
    "--encoding",
    "UTF8",
  ]);
  await writeClusterPointer(pgDir, old);
  startCluster(18);
  for (const database of DATABASES) {
    await withDb("postgres", (c) => c.query(`CREATE DATABASE ${database}`));
    await withDb(database, async (c) => {
      await c.query(`CREATE TABLE search_documents (
        title text NOT NULL, body text NOT NULL,
        tsv tsvector GENERATED ALWAYS AS (setweight(to_tsvector('english', coalesce(title,'')), 'A') || setweight(to_tsvector('english', coalesce(body,'')), 'B')) STORED)`);
      await c.query(
        "CREATE INDEX search_documents_tsv_idx ON search_documents USING gin (tsv)",
      );
      await c.query(
        `INSERT INTO search_documents (title, body) VALUES ('Running dogs', 'the quick brown foxes jumped'), ('Pages', 'notes about ${database}')`,
      );
      await c.query("CREATE SEQUENCE s; SELECT nextval('s'), nextval('s')");
    });
  }
}, 600_000);

afterAll(async () => {
  if (sandboxed) return;
  stopAny();
  await rm(root, { recursive: true, force: true });
});

/** The scratch cluster is the old one, untouched and serving, with nothing of the new one left. */
async function expectBackOnOld(): Promise<void> {
  expect(await pointerMajor(pgDir)).toBe(18);
  const left = (await readdir(pgDir)).filter(
    (n) => n.startsWith("data-pg19") || n.includes("upgrade-copy"),
  );
  expect(left).toEqual([]);
  expect(existsSync(join(pgDir, "data-pg18", "postmaster.pid"))).toBe(true);
  for (const database of DATABASES) {
    expect((await documents(database)).map((d) => d.title)).toEqual([
      "Pages",
      "Running dogs",
    ]);
  }
}

describe.skipIf(sandboxed)(
  "a failure at each step rolls back to the old cluster",
  () => {
    const steps: UpgradeStep[] = [
      "prepare",
      "check",
      "hold-backends",
      "hold-services",
      "stop",
      "copy",
      "pg-upgrade",
      "install",
      "commit",
      "start",
    ];
    for (const step of steps) {
      test(`at "${step}"`, async () => {
        calls.length = 0;
        reports.length = 0;
        const outcome = await retryUpgrade(await options(step));
        expect(outcome).toMatchObject({
          kind: "failed",
          step,
          stillServing: true,
        });
        await expectBackOnOld();
        expect(await readFailureMark(upgradePaths(pgDir))).toMatchObject({
          step,
          from: 18,
          to: 19,
        });
        expect(reports).toHaveLength(1);
        expect(reports[0]).toMatchObject({ step, stillServing: true });
        // Whatever was held is let go again.
        if (calls.some((c) => c.startsWith("hold-backends"))) {
          expect(calls).toContain("restart-backends: fake-backend");
        }
        if (calls.some((c) => c.startsWith("hold-services"))) {
          expect(calls).toContain("release-services");
        }
        // A mark stands: the next plain run does not retry on its own.
        expect((await runUpgrade(await options())).kind).toBe("blocked");
      }, 300_000);
    }
  },
);

describe.skipIf(sandboxed)(
  "a fixup that fails once the new cluster is up",
  () => {
    test("goes forward: the backends come back on the new major, and the next run reruns the fixups", async () => {
      calls.length = 0;
      reports.length = 0;
      const outcome = await retryUpgrade(await options("fixups"));
      expect(outcome).toMatchObject({ kind: "upgraded", from: 18, to: 19 });
      if (outcome.kind !== "upgraded") throw new Error("unreachable");
      expect(outcome.fixupError).toContain("injected failure");
      expect(await pointerMajor(pgDir)).toBe(19);
      expect(reports).toMatchObject([
        { step: "fixups", stillServing: true, onMajor: 19 },
      ]);
      expect(calls.at(-1)).toBe("restart-backends: fake-backend");
      const paths = upgradePaths(pgDir);
      expect(await readStatus(paths)).toMatchObject({
        state: "committed",
        fixups: "failed",
        pendingRestart: [],
      });
      // The next run reruns them first. (Its plan then reads data-pg19's
      // PG_VERSION, which this suite's stand-in left at 18 — production
      // refuses that, loudly; see the header.)
      await runUpgrade(await options()).catch((err: unknown) => {
        if (
          !(err instanceof Error) ||
          !err.message.includes("but its name says 19")
        )
          throw err;
      });
      expect(await readStatus(paths)).toMatchObject({
        state: "committed",
        fixups: "done",
      });
      // Back to 18 for the rest of the suite, through --revert.
      expect(await revertUpgrade(await options())).toEqual({
        kind: "reverted",
        from: 18,
        to: 19,
      });
      expect(await pointerMajor(pgDir)).toBe(18);
    }, 300_000);
  },
);

describe.skipIf(sandboxed)("the upgrade", () => {
  test("upgrades every database, leaves the old dir unmodified, and runs the fixups", async () => {
    calls.length = 0;
    reports.length = 0;
    const relationFiles = () =>
      spawnSync("find", [join(pgDir, "data-pg18", "base"), "-type", "f"], {
        encoding: "utf8",
      })
        .stdout.split("\n")
        .sort();
    const before = relationFiles();
    const outcome = await retryUpgrade(await options());
    expect(outcome).toMatchObject({ kind: "upgraded", from: 18, to: 19 });
    expect(reports).toEqual([]);
    expect(await pointerMajor(pgDir)).toBe(19);
    expect(existsSync(join(pgDir, "data-pg19", "postmaster.pid"))).toBe(true);
    expect(existsSync(join(pgDir, "data-pg18", "postmaster.pid"))).toBe(false);
    expect(existsSync(join(pgDir, "data-pg18.upgrade-copy"))).toBe(false);
    // The swap moved only the copy's files: no file of the old dir went
    // anywhere (the old cluster itself may add its relcache init files).
    const after = new Set(relationFiles());
    expect(before.filter((f) => !after.has(f))).toEqual([]);
    for (const database of DATABASES) {
      const docs = await documents(database);
      expect(docs.map((d) => d.title)).toEqual(["Pages", "Running dogs"]);
      expect(docs[1]!.tsv).toContain("'run':1A");
      // The fixup's rewrite rebuilt the index: a search uses it and finds the row.
      const hits = await withDb(database, (c) =>
        queryRows(c, {
          sql: "SELECT title FROM search_documents WHERE tsv @@ to_tsquery('english', 'fox')",
          row: z.object({ title: z.string() }),
        }),
      );
      expect(hits.map((h) => h.title)).toEqual(["Running dogs"]);
    }
    expect(calls[0]).toStartWith("hold-backends: Migrating PostgreSQL 18 → 19");
    expect(calls.at(-1)).toBe("restart-backends: fake-backend");
    const status = await readStatus(upgradePaths(pgDir));
    expect(status).toMatchObject({
      state: "committed",
      from: 18,
      to: 19,
      oldDirDeletedAt: null,
    });
  }, 300_000);

  test("an interrupted window after the commit is finished, not undone", async () => {
    const paths = upgradePaths(pgDir);
    const committed = await readStatus(paths);
    stopAny();
    servicesHeld = true;
    await writeStatus(paths, {
      state: "upgrading",
      from: 18,
      to: 19,
      step: "fixups",
      startedAt: new Date().toISOString(),
      pid: 1,
      attempt: 1,
      heldBackends: ["fake-backend"],
      estimateSeconds: 40,
    });
    calls.length = 0;
    const outcome = await runUpgrade(await options());
    expect(outcome).toMatchObject({ kind: "upgraded" });
    expect(await pointerMajor(pgDir)).toBe(19);
    expect(calls).toEqual([
      "release-services",
      "restart-backends: fake-backend",
    ]);
    expect((await documents("app_one")).length).toBe(2);
    expect(committed?.state).toBe("committed");
  }, 300_000);

  test("--revert puts the old cluster back, losing what was written since", async () => {
    await withDb("app_one", (c) =>
      c.query(
        "INSERT INTO search_documents (title, body) VALUES ('After', 'written on 19')",
      ),
    );
    const outcome = await revertUpgrade(await options());
    expect(outcome).toEqual({ kind: "reverted", from: 18, to: 19 });
    expect(await pointerMajor(pgDir)).toBe(18);
    expect((await documents("app_one")).map((d) => d.title)).toEqual([
      "Pages",
      "Running dogs",
    ]);
    const status = await readStatus(upgradePaths(pgDir));
    if (status?.state !== "reverted")
      throw new Error(`status ${status?.state}`);
    expect(existsSync(status.setAside)).toBe(true);
    // Reverted is marked: no automatic upgrade until --retry.
    expect((await runUpgrade(await options())).kind).toBe("blocked");
    // The retention sweep deletes every set-aside cluster (this one and the
    // earlier revert's) once its 30 days have passed, read from its name.
    const deleteAfter =
      Number(/reverted-(\d+)$/.exec(status.setAside)![1]) +
      OLD_DIR_RETENTION_MS;
    await sweepRetainedDirs(pgDir, deleteAfter - 1, () => {});
    expect(existsSync(status.setAside)).toBe(true);
    await sweepRetainedDirs(pgDir, deleteAfter, () => {});
    expect(existsSync(status.setAside)).toBe(false);
    expect(
      (await readdir(pgDir)).filter((n) => n.includes(".reverted-")),
    ).toEqual([]);
  }, 300_000);

  test("an interrupted window before the commit is cleaned up and retried once", async () => {
    const paths = upgradePaths(pgDir);
    stopAny();
    servicesHeld = true;
    run([
      "mkdir",
      "-p",
      join(pgDir, "data-pg19.partial"),
      join(pgDir, "data-pg18.upgrade-copy"),
    ]);
    await writeStatus(paths, {
      state: "upgrading",
      from: 18,
      to: 19,
      step: "copy",
      startedAt: new Date().toISOString(),
      pid: 1,
      attempt: 1,
      heldBackends: ["fake-backend"],
      estimateSeconds: 40,
    });
    // The revert's mark would block the retry: clear it as `--retry` does.
    calls.length = 0;
    const outcome = await retryUpgrade(await options());
    expect(outcome).toMatchObject({ kind: "upgraded", from: 18, to: 19 });
    expect(calls.slice(0, 2)).toEqual([
      "release-services",
      "restart-backends: fake-backend",
    ]);
    expect(await pointerMajor(pgDir)).toBe(19);
    // The old cluster's committed status names its retention, and the sweep keeps it until then.
    const status = await readStatus(paths);
    if (status?.state !== "committed")
      throw new Error(`status ${status?.state}`);
    await sweepRetainedDirs(
      pgDir,
      Date.parse(status.oldDirDeleteAfter),
      () => {},
    );
    expect(existsSync(status.oldDir)).toBe(false);
  }, 300_000);
});
