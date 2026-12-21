import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawn, type ChildProcess } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  watch,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scriptPath } from "@plugins/infra/plugins/paths/plugins/repo-root/core";
import {
  type AppPath,
  asAppPath,
} from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import type { Updater } from "../../core/internal/updater";
import {
  armPutBackGuard,
  holdUpgradeLock,
  openJournal,
  putBackInterrupted,
  UpgradeRunningError,
} from "./put-back";

let dir: AppPath;
let syncs: string[];
beforeEach(() => {
  dir = asAppPath(mkdtempSync(join(tmpdir(), "deps-put-back-")));
  syncs = [];
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const fake: Updater = {
  id: "fake",
  description: "a test updater",
  files: async () => ["fake.lock"],
  detect: async () => [],
  plan: async () => ({ moves: [], outdated: [] }),
  apply: async () => {},
  sync: async () => {
    syncs.push("fake");
  },
  smoke: async () => [],
  holds: { file: "fake.ts", read: async () => [] },
};
const updaterOf = (id: string) => (id === "fake" ? fake : undefined);

const paths = () => ({
  journal: join(dir, "data", "put-back.json"),
  lock: asAppPath(join(dir, "data", "upgrade.lock")),
  receipt: join(dir, "data", "receipt.json"),
});

/** A run's receipt as the runner leaves it mid-run. */
function runningReceipt(path: string, pid: number) {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(
    path,
    JSON.stringify({ pid, verdict: "running", error: null, finishedAt: null }),
  );
}

describe("put-back journal", () => {
  test("a journal with bytes puts the files back, re-syncs, closes the receipt", async () => {
    const p = paths();
    writeFileSync(join(dir, "fake.lock"), "pkg = 1\n");
    writeFileSync(join(dir, "new.lock"), "absent before\n");
    const journal = openJournal(p.journal, p.receipt);
    runningReceipt(p.receipt, process.pid);
    journal.record(
      new Map([
        ["fake.lock", "pkg = 1\n"],
        ["new.lock", null],
      ]),
      ["fake"],
    );
    // The moves, then a death: nothing clears the journal.
    writeFileSync(join(dir, "fake.lock"), "pkg = 2\n");

    const did = await putBackInterrupted({
      root: dir,
      journalPath: p.journal,
      updaterOf,
      log: () => {},
    });
    expect(did).toBe(true);
    expect(readFileSync(join(dir, "fake.lock"), "utf8")).toBe("pkg = 1\n");
    expect(existsSync(join(dir, "new.lock"))).toBe(false);
    expect(syncs).toEqual(["fake"]);
    expect(existsSync(p.journal)).toBe(false);
    const receipt = JSON.parse(readFileSync(p.receipt, "utf8"));
    expect(receipt.verdict).toBe("aborted");
    expect(receipt.error).toContain("put back");
    expect(receipt.finishedAt).not.toBeNull();
  });

  test("a run that died before its first move only has its receipt closed", async () => {
    const p = paths();
    openJournal(p.journal, p.receipt);
    runningReceipt(p.receipt, process.pid);
    expect(
      await putBackInterrupted({
        root: dir,
        journalPath: p.journal,
        updaterOf,
        log: () => {},
      }),
    ).toBe(true);
    expect(syncs).toEqual([]);
    const receipt = JSON.parse(readFileSync(p.receipt, "utf8"));
    expect(receipt.verdict).toBe("aborted");
    expect(receipt.error).toContain("moved nothing");
  });

  test("another run's receipt since is left alone", async () => {
    const p = paths();
    openJournal(p.journal, p.receipt);
    runningReceipt(p.receipt, process.pid + 1);
    await putBackInterrupted({
      root: dir,
      journalPath: p.journal,
      updaterOf,
      log: () => {},
    });
    expect(JSON.parse(readFileSync(p.receipt, "utf8")).verdict).toBe("running");
  });

  test("no journal: nothing to do", async () => {
    expect(
      await putBackInterrupted({
        root: dir,
        journalPath: paths().journal,
        updaterOf,
        log: () => {},
      }),
    ).toBe(false);
  });

  test("an updater this command cannot resolve refuses before touching anything", async () => {
    const p = paths();
    writeFileSync(join(dir, "fake.lock"), "pkg = 2\n");
    openJournal(p.journal, p.receipt).record(
      new Map([["fake.lock", "pkg = 1\n"]]),
      ["npm"],
    );
    await expect(
      putBackInterrupted({
        root: dir,
        journalPath: p.journal,
        updaterOf,
        log: () => {},
      }),
    ).rejects.toThrow("deps upgrade --put-back");
    expect(readFileSync(join(dir, "fake.lock"), "utf8")).toBe("pkg = 2\n");
  });

  test("settle keeps a journal with bytes, removes an empty one; clear empties it until settle", () => {
    const p = paths();
    const empty = openJournal(p.journal, p.receipt);
    empty.settle();
    expect(existsSync(p.journal)).toBe(false);
    const full = openJournal(p.journal, p.receipt);
    full.record(new Map([["fake.lock", "x"]]), ["fake"]);
    full.settle();
    expect(existsSync(p.journal)).toBe(true);
    full.clear();
    // Kept, without bytes, so a kill before the receipt is written still has it closed.
    const cleared = JSON.parse(readFileSync(p.journal, "utf8"));
    expect(cleared.files).toBeNull();
    expect(cleared.receiptPath).toBe(p.receipt);
    full.settle();
    expect(existsSync(p.journal)).toBe(false);
  });
});

describe("upgrade lock", () => {
  test("one run per checkout", () => {
    const { lock } = paths();
    const held = holdUpgradeLock(lock);
    expect(() => holdUpgradeLock(lock)).toThrow(UpgradeRunningError);
    held.close();
    holdUpgradeLock(lock).close();
  });
});

/** A process holding `lock` exclusively (the repo's flock-wait child), once it says so. */
async function lockHolder(lock: string): Promise<ChildProcess> {
  const child = spawn(
    process.execPath,
    [scriptPath("plugins/packages/plugins/flock/scripts/flock-wait.ts")],
    {
      env: {
        ...process.env,
        FLOCK_WAIT_FILE: lock,
        FLOCK_WAIT_MODE: "exclusive",
      },
      stdio: ["pipe", "pipe", "inherit"],
    },
  );
  await new Promise<void>((resolve, reject) => {
    child.stdout!.on("data", (chunk: Buffer) => {
      if (chunk.toString().startsWith("granted")) resolve();
      else reject(new Error(`flock-wait: ${chunk.toString()}`));
    });
    child.on("exit", (code) => reject(new Error(`flock-wait exited ${code}`)));
  });
  return child;
}

/** Resolves once `path` exists (watched, not polled), or rejects after `ms`. */
function appears(path: string, ms: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const parent = join(path, "..");
    const done = () => {
      if (!existsSync(path)) return;
      watcher.close();
      clearTimeout(timer);
      resolve();
    };
    const watcher = watch(parent, done);
    const timer = setTimeout(() => {
      watcher.close();
      reject(new Error(`${path} did not appear in ${ms} ms`));
    }, ms);
    done();
  });
}

/** Resolves once the file at `path` contains `text` (watched), or rejects after `ms`. */
function logSays(path: string, text: string, ms: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = () => {
      if (!existsSync(path) || !readFileSync(path, "utf8").includes(text))
        return;
      watcher.close();
      clearTimeout(timer);
      resolve();
    };
    const watcher = watch(join(path, ".."), done);
    const timer = setTimeout(() => {
      watcher.close();
      reject(new Error(`${path} did not say "${text}" in ${ms} ms`));
    }, ms);
    done();
  });
}

describe("put-back guard", () => {
  test("a SIGKILLed run: the guard puts the bytes back itself, then runs the re-sync", async () => {
    const p = paths();
    const marker = join(dir, "put-back-ran");
    writeFileSync(join(dir, "x"), "moved\n");
    runningReceipt(p.receipt, process.pid);
    const holder = await lockHolder(p.lock);
    openJournal(p.journal, p.receipt).record(new Map([["x", "before\n"]]), [
      "fake",
    ]);
    await armPutBackGuard({
      root: dir,
      lock: p.lock,
      journal: p.journal,
      log: asAppPath(join(dir, "guard.log")),
      putBack: ["/bin/sh", "-c", `echo ran > '${marker}'`],
    });
    holder.kill("SIGKILL");
    await appears(marker, 15_000);
    // The bytes were back before the re-sync command started.
    expect(readFileSync(join(dir, "x"), "utf8")).toBe("before\n");
    expect(JSON.parse(readFileSync(p.journal, "utf8")).restored).toBe(true);
    expect(readFileSync(join(dir, "guard.log"), "utf8")).toContain(
      "re-syncing the installs (fake)",
    );
    // What the re-sync command (`--put-back`) does next: sync, close, remove.
    await putBackInterrupted({
      root: dir,
      journalPath: p.journal,
      updaterOf,
      log: () => {},
    });
    expect(syncs).toEqual(["fake"]);
    expect(readFileSync(join(dir, "x"), "utf8")).toBe("before\n");
    expect(JSON.parse(readFileSync(p.receipt, "utf8")).verdict).toBe("aborted");
    expect(existsSync(p.journal)).toBe(false);
  });

  test("a run killed with no moves in place: the guard closes its receipt, spawns nothing", async () => {
    const p = paths();
    const marker = join(dir, "put-back-ran");
    runningReceipt(p.receipt, process.pid);
    const holder = await lockHolder(p.lock);
    openJournal(p.journal, p.receipt);
    await armPutBackGuard({
      root: dir,
      lock: p.lock,
      journal: p.journal,
      log: asAppPath(join(dir, "guard.log")),
      putBack: ["/bin/sh", "-c", `echo ran > '${marker}'`],
    });
    holder.kill("SIGKILL");
    await logSays(
      join(dir, "guard.log"),
      "died with no moves in place",
      15_000,
    );
    expect(JSON.parse(readFileSync(p.receipt, "utf8")).verdict).toBe("aborted");
    expect(existsSync(p.journal)).toBe(false);
    expect(existsSync(marker)).toBe(false);
  });

  test("a run that ended with no journal leaves its guard nothing to do", async () => {
    const p = paths();
    const marker = join(dir, "put-back-ran");
    const holder = await lockHolder(p.lock);
    await armPutBackGuard({
      root: dir,
      lock: p.lock,
      journal: p.journal,
      log: asAppPath(join(dir, "guard.log")),
      putBack: ["/bin/sh", "-c", `echo ran > '${marker}'`],
    });
    holder.kill("SIGKILL");
    await logSays(join(dir, "guard.log"), "nothing to put back", 15_000);
    expect(existsSync(marker)).toBe(false);
  });

  test("another run's journal is not the guard's to put back", async () => {
    const p = paths();
    writeFileSync(join(dir, "x"), "moved\n");
    const holder = await lockHolder(p.lock);
    openJournal(p.journal, p.receipt).record(new Map([["x", "before\n"]]), [
      "fake",
    ]);
    const other = JSON.parse(readFileSync(p.journal, "utf8"));
    writeFileSync(
      p.journal,
      JSON.stringify({ ...other, pid: process.pid + 1 }),
    );
    await armPutBackGuard({
      root: dir,
      lock: p.lock,
      journal: p.journal,
      log: asAppPath(join(dir, "guard.log")),
      putBack: ["/bin/sh", "-c", "exit 0"],
    });
    holder.kill("SIGKILL");
    await logSays(join(dir, "guard.log"), "nothing to put back", 15_000);
    expect(readFileSync(join(dir, "x"), "utf8")).toBe("moved\n");
  });
});
