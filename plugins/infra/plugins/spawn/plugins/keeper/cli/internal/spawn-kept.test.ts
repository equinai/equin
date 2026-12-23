/**
 * What a program started ends with it, a process that detached included,
 * however the run ends. Real processes: what is asserted is the kernel's.
 */
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BuildSource } from "@plugins/infra/plugins/deps/plugins/build/deps";
import { ensureDep, type Ready } from "@plugins/infra/plugins/deps/deps";
import { asAppPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import { execContextForTests } from "@plugins/infra/plugins/jobs/plugins/supervised-job/core/testing";
import { spawnToFile } from "@plugins/infra/plugins/spawn/core";
import { REPO_ROOT } from "@plugins/infra/plugins/paths/plugins/repo-root/core";
import { listProcesses } from "@plugins/packages/plugins/proc-table/core";
import { isProcessAlive } from "@plugins/packages/plugins/process-alive/core";
import { processKeeper } from "../../deps";
import { spawnKept, type KeptChild } from "./spawn-kept";

// Two sessions away from the program and reparented to pid 1, spinning. Its
// own bound, should what is tested here be what is broken: 60 s.
const DETACHED_LOOP = `perl -MPOSIX -e 'fork and exit; setsid; fork and exit; open(F, ">", $ARGV[0]); print F $$; close F; my $end = time + 60; 1 while time < $end'`;

let keeper: Ready<BuildSource>;
const strays: number[] = [];

afterEach(() => {
  for (const pid of strays.splice(0))
    if (isProcessAlive(pid)) process.kill(pid, "SIGKILL");
});

async function until(what: string, ok: () => boolean): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (ok()) return;
    await Bun.sleep(25);
  }
  throw new Error(`timed out waiting: ${what}`);
}

const pidIn = (path: string): number => {
  const pid = Number(readFileSync(path, "utf8"));
  strays.push(pid);
  return pid;
};
const written = (path: string): boolean =>
  existsSync(path) && readFileSync(path, "utf8") !== "";

function scratch() {
  const dir = mkdtempSync(join(tmpdir(), "spawn-kept-"));
  return { dir, pidFile: join(dir, "detached.pid") };
}

/** `sh -c script` under the keeper. */
function kept(
  dir: string,
  script: string,
  onSpawn?: (child: KeptChild) => void,
) {
  return spawnKept(keeper, ["/bin/sh", "-c", script], {
    cwd: dir,
    env: process.env,
    outputPath: asAppPath(join(dir, "out")),
    recordPath: join(dir, "record"),
    onSpawn,
  });
}

/** Start the detached loop and go on once it runs. */
const startLoop = (pidFile: string): string =>
  `${DETACHED_LOOP} ${pidFile}; until [ -s ${pidFile} ]; do sleep 0.02; done`;

// The keeper reads responsibility, which only macOS keeps.
describe.skipIf(process.platform !== "darwin")("spawnKept", () => {
  beforeAll(async () => {
    keeper = await ensureDep(processKeeper, execContextForTests());
    // A cold compiler on a loaded host takes well over bun's 5 s.
  }, 120_000);

  test("a detached process is ended and named; the exit code is the program's", async () => {
    const { dir, pidFile } = scratch();
    const r = await kept(dir, `${startLoop(pidFile)}; echo said; exit 7`);
    const pid = pidIn(pidFile);
    expect(r.exitCode).toBe(7);
    expect(readFileSync(join(dir, "out"), "utf8")).toBe("said\n");
    expect(r.leftBehind.map((p) => p.pid)).toEqual([pid]);
    expect(r.leftBehind[0]!.command).toContain("perl");
    await until("the loop is gone", () => !isProcessAlive(pid));
  }, 30_000);

  test("a program that leaves nothing reports nothing, and its signal is its own", async () => {
    const quiet = await kept(scratch().dir, "exit 0");
    expect([quiet.exitCode, quiet.leftBehind]).toEqual([0, []]);
    const killed = await kept(scratch().dir, "kill -SEGV $$");
    expect(killed.signalCode).toBe("SIGSEGV");
    // sh answers for a program that does not exist; the keeper for its own.
    const missing = await spawnKept(keeper, ["/no/such/program"], {
      cwd: tmpdir(),
      env: process.env,
      outputPath: asAppPath(join(scratch().dir, "out")),
      recordPath: join(scratch().dir, "record"),
    });
    expect(missing.exitCode).toBe(127);
  }, 30_000);

  test("one that detaches as the program ends does not slip past the listing", async () => {
    const { dir } = scratch();
    // Compiled: an interpreter is too slow to fork inside one listing.
    const source = join(dir, "daemonize.c");
    writeFileSync(
      source,
      `#include <unistd.h>
#include <stdlib.h>
#include <stdio.h>
int main(int c, char **v) {
  if (fork()) _exit(0);
  setsid();
  for (int i = 0; i < 5; i++) if (fork()) _exit(0);
  FILE *f = fopen(v[1], "w"); fprintf(f, "%d", getpid()); fclose(f);
  sleep(30);
}`,
    );
    const program = join(dir, "daemonize");
    const cc = Bun.spawnSync(["cc", "-o", program, source]);
    if (cc.exitCode !== 0) throw new Error(cc.stderr.toString());
    const pidFiles = Array.from({ length: 40 }, (_, i) =>
      join(dir, `${i}.pid`),
    );
    for (const pidFile of pidFiles)
      await spawnKept(keeper, [program, pidFile], {
        cwd: dir,
        env: process.env,
        outputPath: asAppPath(join(dir, "out")),
        recordPath: `${pidFile}.record`,
      });
    // One that escaped the last run may not have written its pid yet. No file:
    // it was ended before it got there.
    await Bun.sleep(300);
    const escaped = pidFiles.filter(written).map(pidIn).filter(isProcessAlive);
    expect(escaped).toEqual([]);
  }, 60_000);

  test("a keeper whose caller is already gone starts nothing", async () => {
    const { dir } = scratch();
    const ran = join(dir, "ran");
    // Told a caller that is not its parent, as when its parent has just died.
    const r = Bun.spawnSync([
      join(keeper.dir, "keeper"),
      "999999",
      join(dir, "record"),
      "touch",
      ran,
    ]);
    expect(r.exitCode).toBe(0);
    expect(existsSync(ran)).toBe(false);
  });

  test("processes the program did not start are left alone", async () => {
    const before = Bun.spawn(["/bin/sleep", "60"], { detached: true });
    strays.push(before.pid);
    const during: { pid: number | null } = { pid: null };
    const { dir, pidFile } = scratch();
    const r = await kept(dir, `${startLoop(pidFile)}; sleep 0.3`, () => {
      during.pid = Bun.spawn(["/bin/sleep", "60"], { detached: true }).pid;
      strays.push(during.pid);
    });
    pidIn(pidFile);
    expect(r.leftBehind).toHaveLength(1);
    expect(isProcessAlive(before.pid)).toBe(true);
    expect(isProcessAlive(during.pid!)).toBe(true);
  }, 30_000);

  test("`end` ends a program that ignores signals, and what it detached", async () => {
    const { dir, pidFile } = scratch();
    const armed: { child: KeptChild | null } = { child: null };
    const run = kept(
      dir,
      `trap '' TERM INT HUP; ${startLoop(pidFile)}; while :; do sleep 0.1; done`,
      (child) => {
        armed.child = child;
      },
    );
    await until("the loop runs", () => written(pidFile));
    const program = armed.child!.programPid()!;
    expect(isProcessAlive(program)).toBe(true);
    armed.child!.end();
    expect((await run).signalCode).toBe("SIGKILL");
    const loop = pidIn(pidFile);
    await until("both gone", () => ![program, loop].some(isProcessAlive));
  }, 30_000);

  test("a keeper that is killed itself still takes the program with it", async () => {
    const { dir, pidFile } = scratch();
    const run = kept(dir, `echo $$ > ${pidFile}; sleep 60`);
    await until("the program runs", () => written(pidFile));
    const program = pidIn(pidFile);
    const list = listProcesses();
    if (list.kind !== "read") throw new Error(list.reason);
    process.kill(
      list.processes.find((p) => p.pid === program)!.ppid,
      "SIGKILL",
    );
    expect((await run).signalCode).toBe("SIGKILL");
    await until("the program is gone", () => !isProcessAlive(program));
  }, 30_000);

  for (const [how, kill] of [
    ["SIGKILLed", (pid: number) => process.kill(pid, "SIGKILL")],
    ["told to exit", (pid: number) => process.kill(pid, "SIGTERM")],
  ] as const)
    test(`the process that runs it is ${how}: nothing is left`, async () => {
      const { dir, pidFile } = scratch();
      const programFile = join(dir, "program.pid");
      const host = join(dir, "host.ts");
      const script = `echo $$ > ${programFile}; ${startLoop(pidFile)}; sleep 60`;
      writeFileSync(
        host,
        `
import { spawnKept } from ${JSON.stringify(join(import.meta.dir, "spawn-kept.ts"))};
process.on("SIGTERM", () => process.exit(143));
await spawnKept(${JSON.stringify({ dir: keeper.dir })} as never, ["/bin/sh", "-c", ${JSON.stringify(script)}], {
  cwd: ${JSON.stringify(dir)}, env: process.env, recordPath: ${JSON.stringify(join(dir, "record"))},
});
`,
      );
      const ended = spawnToFile([process.execPath, host], {
        cwd: REPO_ROOT,
        outputPath: asAppPath(join(dir, "host-out")),
        onSpawn: (child) => {
          void until("the loop runs", () => written(pidFile)).then(() =>
            kill(child.pid),
          );
        },
      });
      await ended;
      const pids = [pidIn(pidFile), pidIn(programFile)];
      await until("all gone", () => !pids.some(isProcessAlive));
    }, 30_000);

  test("a test file that fails, and one that times out, leave nothing", async () => {
    const { dir } = scratch();
    const cases = {
      fails: `expect(1).toBe(2);`,
      "times-out": `await new Promise(() => {});`,
    };
    for (const [name, body] of Object.entries(cases)) {
      const pidFile = join(dir, `${name}.pid`);
      writeFileSync(
        join(dir, `${name}.test.ts`),
        `import { expect, test } from "bun:test";
test("${name}", async () => {
  await Bun.spawn(["/bin/sh", "-c", ${JSON.stringify(startLoop(pidFile))}]).exited;
  ${body}
}, 3_000);`,
      );
      const r = await spawnKept(
        keeper,
        [process.execPath, "test", `./${name}.test.ts`],
        {
          cwd: dir,
          env: process.env,
          outputPath: asAppPath(join(dir, `${name}.out`)),
          recordPath: join(dir, `${name}.record`),
        },
      );
      const pid = pidIn(pidFile);
      expect(r.exitCode).toBe(1);
      expect(r.leftBehind.map((p) => p.pid)).toContain(pid);
      await until(`${name}: gone`, () => !isProcessAlive(pid));
    }
  }, 60_000);
});
