import { expect, test } from "bun:test";
import type { ListedProcess } from "@plugins/packages/plugins/proc-table/core";
import { clickApprove } from "@plugins/auth/plugins/privileged-access/server/testing";
import { worktreeDbScenario } from "@plugins/database/plugins/db-test-fixture/plugins/worktree-db/server/testing";
import {
  createDateFormatter,
  DEFAULT_DATE_FORMAT_PREFS,
} from "@plugins/fields/plugins/date/plugins/format/core/testing";
import { spawnPassthrough } from "@plugins/infra/plugins/spawn/core";
import { processStop } from "./permission";
import {
  describeTarget,
  findTargets,
  listNow,
  readArgv,
  type StopTarget,
} from "./processes";
import { stopProcesses, stopResult, type StopPorts } from "./stop";

const fmt = createDateFormatter(DEFAULT_DATE_FORMAT_PREFS);
const real: StopPorts = {
  list: listNow,
  signal: (pid, signal) => void process.kill(pid, signal),
  sleep: (ms) => Bun.sleep(ms),
};

/** A real child running `script`, and it as the kernel lists it once it said it is ready. */
async function child(script: string) {
  let pid = 0;
  const ended = spawnPassthrough(["/bin/sh", "-c", script], {
    onSpawn: (c) => {
      pid = c.pid;
    },
  });
  while (pid === 0) await Bun.sleep(10);
  // Its trap is set by its first line.
  await Bun.sleep(300);
  const listed = listNow().find((p) => p.pid === pid)!;
  const target: StopTarget = { pid, startUs: listed.startUs, command: script };
  return { target, ended };
}

test("a process is asked to end, forced when it ignores that, and another under its number is left alone", async () => {
  const polite = await child("sleep 300");
  const stubborn = await child("trap '' TERM; exec sleep 300");
  const bystander = await child("sleep 300");
  const outcomes = await stopProcesses(
    [
      polite.target,
      stubborn.target,
      { ...bystander.target, startUs: bystander.target.startUs - 1 },
      { pid: 2_000_000_000, startUs: 1, command: "gone" },
    ],
    real,
  );
  expect(outcomes).toEqual(
    new Map([
      [polite.target.pid, "stopped"],
      [stubborn.target.pid, "killed"],
      [bystander.target.pid, "another-process"],
      [2_000_000_000, "already-ended"],
    ]),
  );
  expect(listNow().some((p) => p.pid === bystander.target.pid)).toBe(true);
  expect(stopResult(outcomes)).toContain("left alone");
  process.kill(bystander.target.pid, "SIGKILL");
  await Promise.all([polite.ended, stubborn.ended, bystander.ended]);
}, 30_000);

// A made-up machine: this backend (20, under launchd's 10), the cluster's
// server and a client's backend of it, an agent and its leftover.
const proc = (
  pid: number,
  ppid: number,
  name: string,
  over: Partial<ListedProcess> = {},
): ListedProcess =>
  ({
    pid,
    ppid,
    pgid: pid,
    uid: 501,
    name,
    startUs: pid * 1000,
    zombie: false,
    ...over,
  }) as ListedProcess;
const argvs: Record<number, string[]> = {
  30: ["/x/postgres", "-D", "/h/u/.equin/postgres"],
  31: ["postgres: app"],
  35: ["/y/postgres", "-D", "/h/u/other"],
  40: ["equin · agent · conv-1798821580-71yt1l"],
  41: ["bun", "test", "\u202eevil\nline"],
};
const machine = {
  list: () => [
    proc(10, 1, "gateway"),
    proc(20, 10, "bun"),
    proc(30, 1, "postgres"),
    proc(31, 30, "postgres"),
    proc(35, 1, "postgres"),
    proc(40, 20, "bun"),
    proc(41, 40, "bun"),
    proc(50, 1, "root-thing", { uid: 0 }),
    proc(51, 40, "bun", { zombie: true }),
  ],
  argv: (pid: number) => argvs[pid] ?? null,
  selfPid: 20,
  uid: 501,
  dataRoot: "/h/u/.equin",
};

test("what each number is comes from the kernel, with whose agent runs it, in readable characters", () => {
  const found = findTargets([41, 41, 35], machine);
  if (found.kind !== "found") throw new Error(found.why);
  expect(found.targets).toEqual([
    {
      pid: 41,
      startUs: 41_000,
      command: "bun test  evil line",
      conversation: "conv-1798821580-71yt1l",
    },
    { pid: 35, startUs: 35_000, command: "/y/postgres -D /h/u/other" },
  ]);
  expect(describeTarget(found.targets[0]!, fmt)).toContain(
    "conv-1798821580-71yt1l",
  );
});

test("never the app itself, its database, another account's process, or one that ended", () => {
  for (const [pid, why] of [
    [20, "own server"],
    [10, "own server"],
    [30, "own server"],
    [31, "own server"],
    [50, "another account"],
    [51, "already ended"],
    [99, "already ended"],
  ] as const) {
    const found = findTargets([41, pid], machine);
    expect(found.kind === "refused" && found.why).toContain(why);
  }
});

test("this process's own line, as the kernel lists it, is refused", () => {
  const found = findTargets([process.pid], {
    list: listNow,
    argv: readArgv,
    selfPid: process.pid,
    uid: process.getuid!(),
    dataRoot: "/nowhere",
  });
  expect(found.kind).toBe("refused");
});

test("a click opens it", async () => {
  await worktreeDbScenario(async (tx) => {
    // Without its words, which read the user's date settings: no config here.
    const wordless = { ...processStop, verbatim: undefined };
    const out = await clickApprove(tx, wordless, {
      processes: [{ pid: 41, startUs: 41_000, command: "bun test" }],
    });
    expect(out).toEqual({ kind: "opened", level: "approved" });
  });
});
