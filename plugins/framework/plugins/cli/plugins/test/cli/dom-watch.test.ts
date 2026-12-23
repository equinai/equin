import { expect, mock, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asAppPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import { REPO_ROOT } from "@plugins/infra/plugins/paths/plugins/repo-root/core";
import { spawnToFile } from "@plugins/infra/plugins/spawn/core";
import { isProcessAlive } from "@plugins/packages/plugins/process-alive/core";
import {
  existsSync,
  readFileSync,
} from "@plugins/packages/plugins/timed-fs/core";
import { parseJunit } from "@plugins/framework/plugins/cli/plugins/test/core";
import { watchDomRun, type DomWatchBounds } from "./dom-watch";

// What this rests on is bun's: a killed worker fails its file and a new worker
// takes the rest. So a REAL `bun test --parallel` is run, over fixture suites,
// and a Bun release that changes it fails here.
const PRELOAD = `
import { afterAll, beforeAll } from "bun:test";
import { appendFileSync } from "node:fs";
import { basename } from "node:path";
import { formatDomProgress } from ${JSON.stringify(join(REPO_ROOT, "plugins/framework/plugins/cli/plugins/test/core/internal/dom-progress.ts"))};
const say = (step) => {
  const { user, system } = process.cpuUsage();
  appendFileSync(process.env.PROGRESS, formatDomProgress({ step, pid: process.pid, file: basename(Bun.main), cpuMs: (user + system) / 1000 }));
};
say("start");
setInterval(() => say("beat"), 100).unref();
beforeAll(() => say("loaded"));
afterAll(() => say("end"));
`;
const PASSES = `import { test } from "bun:test"; test("passes", () => Bun.sleep(20));`;
// Every fixture that never ends does end, after 30 s and by itself: should what
// is tested here fail, nothing is left spinning on the machine. It leaves a file
// saying so, and `gone` fails on it: ending itself is not being ended.
const GIVE_UP = `require("node:fs").writeFileSync("gave-up", ""); process.exit(9);`;
const LOOPS = `import { test } from "bun:test"; test("loops", async () => { const until = Date.now() + 30_000; while (Date.now() < until) await Promise.resolve(); ${GIVE_UP} });`;
const BLOCKS_THEN_GOES_ON = `import { test } from "bun:test"; test("blocks", () => { const until = performance.now() + 2_000; while (performance.now() < until); }, 60_000);`;
// Parked in native code, no CPU spent: the loop never turns again.
const PARKS = `import { test } from "bun:test"; test("parks", () => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30_000); ${GIVE_UP} });`;
const LEAVES = `import { test } from "bun:test"; test("leaves", async () => { await Bun.spawn(["sh", "-c", "sleep 30 & echo $! > left.pid"]).exited; });`;
const LEAVES_THEN_LOOPS = `import { test } from "bun:test"; test("both", async () => { await Bun.spawn(["sh", "-c", "sleep 30 & echo $! > left.pid"]).exited; const until = Date.now() + 30_000; while (Date.now() < until) await Promise.resolve(); ${GIVE_UP} });`;
const NEVER_LOADS = `setTimeout(() => { ${GIVE_UP} }, 30_000); await new Promise(() => {});`;

/** The fixture suites and their preload, in a dir of their own. */
function writeSuites(dir: string, suites: Record<string, string>): string {
  const suitesDir = join(dir, "suites");
  mkdirSync(suitesDir);
  writeFileSync(join(suitesDir, "pre.ts"), PRELOAD);
  writeFileSync(
    join(suitesDir, "bunfig.toml"),
    `[test]\npreload = ["./pre.ts"]\n`,
  );
  for (const [name, code] of Object.entries(suites))
    writeFileSync(join(suitesDir, name), code);
  return suitesDir;
}

/** The workers that wrote a line. */
const pidsIn = (progressPath: string): number[] => [
  ...new Set(
    readFileSync(progressPath, "utf8")
      .trim()
      .split("\n")
      .map((l) => Number(l.split(" ")[1])),
  ),
];

/** The workers of the last `run`, for one that throws. */
let lastRun: { pids: number[]; suitesDir: string } | null = null;

const PROC_TABLE = "@plugins/packages/plugins/proc-table/core";

async function run(
  suites: Record<string, string>,
  bounds: DomWatchBounds,
  o: { crashRunnerOnceLoaded?: number } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "dom-watch-"));
  const suitesDir = writeSuites(dir, suites);
  const progressPath = join(dir, "progress");
  const report = join(dir, "junit.xml");
  const done: number[] = [];
  const armed: { watch: ReturnType<typeof watchDomRun> | null } = {
    watch: null,
  };
  const { exitCode } = await spawnToFile(
    [
      process.execPath,
      "test",
      "--parallel=2",
      "--no-orphans",
      "--reporter=junit",
      `--reporter-outfile=${report}`,
      ...Object.keys(suites).map((name) => `./${name}`),
    ],
    {
      cwd: suitesDir,
      processGroup: "own",
      outputPath: asAppPath(join(dir, "log")),
      env: { ...process.env, PROGRESS: progressPath },
      onSpawn: (child) => {
        armed.watch = watchDomRun({
          progressPath,
          runnerPid: () => child.pid,
          samplePath: (pid) => join(dir, `${pid}.txt`),
          onFilesDone: (n) => done.push(n),
          bounds,
        });
        if (o.crashRunnerOnceLoaded === undefined) return;
        const waiting = setInterval(() => {
          if (!existsSync(progressPath)) return;
          const loaded = readFileSync(progressPath, "utf8").split("loaded");
          if (loaded.length <= o.crashRunnerOnceLoaded!) return;
          clearInterval(waiting);
          process.kill(child.pid, "SIGKILL");
        }, 50);
      },
    },
  );
  const pids = pidsIn(progressPath);
  lastRun = { pids, suitesDir };
  const result = await armed.watch!.end();
  await gone(pids, suitesDir);
  return { exitCode, result, report, done, pids, suitesDir };
}

/** SIGKILL was sent; the kernel ends them a moment later. */
async function gone(pids: number[], suitesDir: string): Promise<void> {
  for (let i = 0; i < 50 && pids.some(isProcessAlive); i++)
    await Bun.sleep(100);
  expect(pids.filter(isProcessAlive)).toEqual([]);
  expect(existsSync(join(suitesDir, "gave-up"))).toBe(false);
}

const PASSING = Object.fromEntries(
  Array.from({ length: 6 }, (_, i) => [`p${i}.test.ts`, PASSES]),
);

test("a file looping in microtasks is ended and named; every other file is reported", async () => {
  const r = await run(
    { "a-loop.test.ts": LOOPS, "b-loop.test.ts": LOOPS, ...PASSING },
    { cpuMs: 1_000, silentMs: 60_000, checkEveryMs: 200 },
  );
  expect(r.exitCode).not.toBe(0);
  expect(r.result.stalled).toBeNull();
  expect(r.result.stuck.map((s) => [s.file, s.kind]).sort()).toEqual([
    ["a-loop.test.ts", "loop"],
    ["b-loop.test.ts", "loop"],
  ]);
  const junit = parseJunit(readFileSync(r.report, "utf8"));
  expect(junit.failures.sort()).toEqual([
    "a-loop.test.ts > (worker crashed)",
    "b-loop.test.ts > (worker crashed)",
  ]);
  expect(junit.files).toHaveLength(8);
  expect(r.done.at(-1)).toBe(6);
}, 60_000);

test("a file that never finishes loading is ended, though its loop turns", async () => {
  const r = await run(
    { "never.test.ts": NEVER_LOADS, ...PASSING },
    { cpuMs: 60_000, silentMs: 2_000, checkEveryMs: 200 },
  );
  expect(r.result.stuck.map((s) => [s.file, s.kind])).toEqual([
    ["never.test.ts", "load"],
  ]);
  expect(parseJunit(readFileSync(r.report, "utf8")).files).toHaveLength(7);
}, 60_000);

test("every worker ended at once does not read as a stalled run", async () => {
  const r = await run(
    { "a-park.test.ts": PARKS, "b-park.test.ts": PARKS, ...PASSING },
    { cpuMs: 60_000, silentMs: 1_500, checkEveryMs: 100 },
  );
  expect(r.result.stalled).toBeNull();
  expect(r.result.stuck.map((s) => [s.file, s.kind]).sort()).toEqual([
    ["a-park.test.ts", "silent"],
    ["b-park.test.ts", "silent"],
  ]);
  expect(parseJunit(readFileSync(r.report, "utf8")).files).toHaveLength(8);
}, 60_000);

// The pause is `sample`'s, which is macOS's.
test.if(process.platform === "darwin")(
  "a worker that goes on while it is sampled is left alone",
  async () => {
    const r = await run(
      { "blocks.test.ts": BLOCKS_THEN_GOES_ON, ...PASSING },
      { cpuMs: 1_000, silentMs: 60_000, checkEveryMs: 100 },
    );
    expect(r.exitCode).toBe(0);
    expect(r.result.stuck).toEqual([]);
  },
  60_000,
);

test("a run over before the first check leaves nothing running", async () => {
  const r = await run(
    { "leaves.test.ts": LEAVES, ...PASSING },
    { cpuMs: 60_000, silentMs: 60_000, checkEveryMs: 60_000 },
  );
  expect(r.exitCode).toBe(0);
  const left = Number(readFileSync(join(r.suitesDir, "left.pid"), "utf8"));
  // Named where a group can be listed; killed everywhere.
  expect(r.result.leftBehind.map((p) => p.pid)).toEqual(
    process.platform === "darwin" ? [left] : [],
  );
  await gone([left], r.suitesDir);
}, 60_000);

/**
 * A stand-in for the CLI, in a process of its own: it runs the looping files it
 * is given as `runDomFilesUnderBun` does, under a keeper or not, and says so
 * (the runner's pid) once all of them loop.
 */
const HOST = `
import { spawnKept } from ${JSON.stringify(join(REPO_ROOT, "plugins/infra/plugins/spawn/plugins/keeper/cli/index.ts"))};
import { testKeeper } from ${JSON.stringify(join(REPO_ROOT, "plugins/framework/plugins/cli/plugins/test/cli/keeper.ts"))};
import { watchDomRun } from ${JSON.stringify(join(REPO_ROOT, "plugins/framework/plugins/cli/plugins/test/cli/dom-watch.ts"))};
import { installFatalSignalExit } from ${JSON.stringify(join(REPO_ROOT, "plugins/framework/plugins/cli/plugins/op-runtime/cli/index.ts"))};
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const [dir, how, under, ...files] = process.argv.slice(2);
const progressPath = dir + "/progress";
let runner = () => null;
let watch;
const looping = setInterval(() => {
  if (!existsSync(progressPath) || readFileSync(progressPath, "utf8").split("loaded").length <= files.length) return;
  clearInterval(looping);
  if (how === "exits") process.exit(0);
  if (how === "exits on an error") void Promise.reject(new Error("fatal")).catch(() => process.exit(1));
  if (how === "throws in a callback") throw new Error("a crash of the CLI");
  if (how === "gives the run up") watch.cancel();
  if (how === "loses its runner to a crash") process.kill(runner(), "SIGKILL");
  writeFileSync(dir + "/looping", String(runner()));
}, 50);
installFatalSignalExit();
await spawnKept(under === "keeper" ? await testKeeper() : null, [process.execPath, "test", "--parallel=2", "--no-orphans", ...files], {
  cwd: dir + "/suites", recordPath: dir + "/keeper", outputPath: dir + "/log",
  env: { ...process.env, PROGRESS: progressPath },
  onSpawn: (child) => { runner = child.programPid; watch = watchDomRun({ progressPath, runnerPid: runner, samplePath: (pid) => dir + "/" + pid + ".txt", onFilesDone: () => {},
    bounds: { cpuMs: 3_000, silentMs: 60_000, checkEveryMs: 200 } }); },
});
await watch.end();
`;

async function startHost(
  suites: Record<string, string>,
  how: string,
  under: "keeper" | "group",
) {
  const dir = mkdtempSync(join(tmpdir(), "dom-watch-exit-"));
  const suitesDir = writeSuites(dir, suites);
  const host = join(dir, "host.ts");
  writeFileSync(host, HOST);
  const files = Object.keys(suites).map((name) => `./${name}`);
  const child = Bun.spawn([process.execPath, host, dir, how, under, ...files], {
    cwd: REPO_ROOT,
    stdio: ["ignore", "ignore", "ignore"],
  });
  const looping = async (): Promise<{ runner: number }> => {
    const said = join(dir, "looping");
    while (!existsSync(said) || readFileSync(said, "utf8") === "") {
      if (child.exitCode !== null) throw new Error("the host exited early");
      await Bun.sleep(50);
    }
    return { runner: Number(readFileSync(said, "utf8")) };
  };
  return { dir, suitesDir, child, looping };
}

// Under a process group alone, which is all there is without a keeper.
// What ends the workers when the CLI goes: its exit hook, except on SIGKILL,
// where bun does it (`--no-orphans`: the runner sees its parent die), and on a
// throw in a callback: Bun prints it and lives on until its work is over, so
// there the watch does it, as for any stuck worker.
test.each([
  ["exits", null, 0],
  ["exits on an error", null, 1],
  ["throws in a callback", null, 1],
  ["loses its runner to a crash", null, 0],
  ["gives the run up", null, 0],
  ["gets Ctrl-C", "SIGINT", 130],
  ["gets SIGTERM", "SIGTERM", 143],
  ["gets SIGKILL", "SIGKILL", 137],
] as const)(
  "no looping worker outlives the CLI when it %s",
  async (how, signal, exits) => {
    const { dir, suitesDir, child, looping } = await startHost(
      { "a.test.ts": LOOPS, "b.test.ts": LOOPS },
      how,
      "group",
    );
    if (signal !== null) {
      await looping();
      child.kill(signal);
    }
    expect(await child.exited).toBe(exits);
    const pids = pidsIn(join(dir, "progress"));
    expect(pids).toHaveLength(2);
    await gone(pids, suitesDir);
  },
  60_000,
);

// The CLI is SIGKILLed where bun cannot end the rest (`--no-orphans`): only
// something outside both can, the keeper. It is macOS's.
test.if(process.platform === "darwin").each([
  [
    "one looping file, run in bun's runner itself",
    { "a.test.ts": LOOPS },
    false,
  ],
  [
    "what a test's own child started",
    { "a.test.ts": LEAVES_THEN_LOOPS, "b.test.ts": LOOPS },
    false,
  ],
  [
    "looping workers whose runner is SIGKILLed too",
    { "a.test.ts": LOOPS, "b.test.ts": LOOPS },
    true,
  ],
] as [string, Record<string, string>, boolean][])(
  "the CLI is SIGKILLed: its keeper ends %s",
  async (_what, suites, runnerToo) => {
    const { dir, suitesDir, child, looping } = await startHost(
      suites,
      "",
      "keeper",
    );
    const { runner } = await looping();
    child.kill("SIGKILL");
    if (runnerToo) process.kill(runner, "SIGKILL");
    await child.exited;
    const pids = [runner, ...pidsIn(join(dir, "progress"))];
    const left = join(suitesDir, "left.pid");
    if (existsSync(left)) pids.push(Number(readFileSync(left, "utf8")));
    await gone(pids, suitesDir);
  },
  60_000,
);

// One kernel read broken, where each is used: by the checks while bun runs, and
// by `end` once the runner crashed under two looping workers.
test.each([
  ["listProcesses", {}],
  ["readProcessGroup", { crashRunnerOnceLoaded: 2 }],
] as const)(
  "%s throws: the workers are ended all the same, and the run says why",
  async (broken, o) => {
    const real = { ...(await import(PROC_TABLE)) };
    await mock.module(PROC_TABLE, () => ({
      ...real,
      [broken]: () => {
        throw new Error("no listing today");
      },
    }));
    try {
      await expect(
        run(
          { "a.test.ts": LOOPS, "b.test.ts": LOOPS },
          { cpuMs: 60_000, silentMs: 60_000, checkEveryMs: 1_500 },
          o,
        ),
      ).rejects.toThrow("no listing today");
    } finally {
      await mock.module(PROC_TABLE, () => real);
    }
    expect(lastRun!.pids).toHaveLength(2);
    await gone(lastRun!.pids, lastRun!.suitesDir);
  },
  60_000,
);
