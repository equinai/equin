import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asAppPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import { REPO_ROOT } from "@plugins/infra/plugins/paths/plugins/repo-root/core";
import { spawnToFile } from "@plugins/infra/plugins/spawn/core";
import { isProcessAlive } from "@plugins/packages/plugins/process-alive/core";
import { readFileSync } from "@plugins/packages/plugins/timed-fs/core";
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
const LOOPS = `import { test } from "bun:test"; test("loops", async () => { for (;;) await Promise.resolve(); });`;
const BLOCKS_THEN_GOES_ON = `import { test } from "bun:test"; test("blocks", () => { const until = performance.now() + 2_000; while (performance.now() < until); }, 60_000);`;
// Parked in native code, no CPU spent: the loop never turns again.
const PARKS = `import { test } from "bun:test"; test("parks", () => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0); });`;
const LEAVES = `import { test } from "bun:test"; test("leaves", async () => { await Bun.spawn(["sh", "-c", "sleep 300 & echo $! > left.pid"]).exited; });`;
const NEVER_LOADS = `await new Promise(() => {});`;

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

async function run(suites: Record<string, string>, bounds: DomWatchBounds) {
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
          runnerPid: child.pid,
          samplePath: (pid) => join(dir, `${pid}.txt`),
          onFilesDone: (n) => done.push(n),
          bounds,
        });
      },
    },
  );
  const result = await armed.watch!.end();
  const pids = pidsIn(progressPath);
  return { exitCode, result, report, done, pids, suitesDir };
}

/** SIGKILL was sent; the kernel ends them a moment later. */
async function gone(pids: number[]): Promise<void> {
  for (let i = 0; i < 50 && pids.some(isProcessAlive); i++)
    await Bun.sleep(100);
  expect(pids.filter(isProcessAlive)).toEqual([]);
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
  expect(r.pids.filter(isProcessAlive)).toEqual([]);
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
  await gone([left]);
}, 60_000);

test("a process that exits mid-run takes a looping worker with it", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dom-watch-exit-"));
  const suitesDir = writeSuites(dir, {
    "a.test.ts": LOOPS,
    "b.test.ts": LOOPS,
  });
  const progressPath = join(dir, "progress");
  const host = join(dir, "host.ts");
  writeFileSync(
    host,
    `
import { spawnToFile } from ${JSON.stringify(join(REPO_ROOT, "plugins/infra/plugins/spawn/core/index.ts"))};
import { watchDomRun } from ${JSON.stringify(join(REPO_ROOT, "plugins/framework/plugins/cli/plugins/test/cli/dom-watch.ts"))};
import { existsSync, readFileSync } from "node:fs";
const progressPath = ${JSON.stringify(progressPath)};
void spawnToFile([process.execPath, "test", "--parallel=2", "./a.test.ts", "./b.test.ts"], {
  cwd: ${JSON.stringify(suitesDir)}, processGroup: "own", outputPath: ${JSON.stringify(join(dir, "log"))},
  env: { ...process.env, PROGRESS: progressPath },
  onSpawn: (child) => void watchDomRun({ progressPath, runnerPid: child.pid, samplePath: () => "", onFilesDone: () => {} }),
});
setInterval(() => {
  if (existsSync(progressPath) && readFileSync(progressPath, "utf8").split("loaded").length > 2) process.exit(0);
}, 50);
`,
  );
  const { exitCode } = await spawnToFile([process.execPath, host], {
    cwd: REPO_ROOT,
    outputPath: asAppPath(join(dir, "host-log")),
  });
  expect(exitCode).toBe(0);
  const pids = pidsIn(progressPath);
  expect(pids).toHaveLength(2);
  await gone(pids);
}, 60_000);
