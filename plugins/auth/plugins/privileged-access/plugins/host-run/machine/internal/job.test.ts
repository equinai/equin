/** The run itself, on real shells in a temp folder. */
import { expect, test } from "bun:test";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clickApprove } from "@plugins/auth/plugins/privileged-access/server/testing";
import { worktreeDbScenario } from "@plugins/database/plugins/db-test-fixture/plugins/worktree-db/server/testing";
import { asAppPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import { envName } from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import { spawnPassthrough } from "@plugins/infra/plugins/spawn/core";
import { isProcessAlive } from "@plugins/packages/plugins/process-alive/core";
import { readOutputEnd } from "./job";
import { OUTPUT_SHOWN } from "./outcome";
import { hostRun } from "./permission";
import { commandEnv, runCommand } from "./run-command";

async function run(command: string, limitMs = 30_000) {
  const cwd = await mkdtemp(join(tmpdir(), "host-run-"));
  const outputPath = asAppPath(join(cwd, "output.log"));
  const outcome = await runCommand({ command, cwd, limitMs, outputPath });
  return { cwd, outcome, output: await readFile(outputPath, "utf8") };
}

test("its exit code, and both its outputs in order", async () => {
  const { outcome, output } = await run("echo a; echo b >&2; exit 3");
  expect(outcome).toEqual({ exitCode: 3, signal: null, timedOut: false });
  expect(output).toBe("a\nb\n");
});

test("its limit ends it, and everything it started", async () => {
  const { outcome, cwd } = await run(
    "sleep 300 & echo $! > child; wait",
    1_000,
  );
  expect(outcome.timedOut).toBe(true);
  const child = Number(await readFile(join(cwd, "child"), "utf8"));
  expect(isProcessAlive(child)).toBe(false);
});

test("what it leaves in the background ends with it", async () => {
  const { outcome, cwd } = await run("sleep 300 & echo $! > child");
  expect(outcome.exitCode).toBe(0);
  const child = Number(await readFile(join(cwd, "child"), "utf8"));
  expect(isProcessAlive(child)).toBe(false);
});

test("the user's Stop, a SIGTERM to the run, ends the command and what it started", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "host-run-"));
  const at = {
    command: "sleep 300 & echo $! > child; wait",
    cwd,
    limitMs: 60_000,
    outputPath: join(cwd, "output.log"),
  };
  let pid = 0;
  const run = spawnPassthrough(
    [
      process.execPath,
      "-e",
      `import { runCommand } from ${JSON.stringify(join(import.meta.dir, "run-command.ts"))};
       await runCommand(${JSON.stringify(at)});`,
    ],
    {
      onSpawn: (c) => {
        pid = c.pid;
      },
    },
  );
  // Until the command said what it started, there is nothing to see end.
  let child = 0;
  for (const end = Date.now() + 20_000; child === 0 && Date.now() < end;) {
    await Bun.sleep(50);
    const said = Bun.file(join(cwd, "child"));
    if (await said.exists()) child = Number(await said.text());
  }
  expect(child).toBeGreaterThan(0);
  process.kill(pid, "SIGTERM");
  expect((await run).exitCode).toBe(143);
  // Killed as the run exited; the kernel lists it until it is reaped.
  for (let i = 0; i < 40 && isProcessAlive(child); i++) await Bun.sleep(50);
  expect(isProcessAlive(child)).toBe(false);
}, 30_000);

test("the app's own variables are not handed to it, the rest is", () => {
  const name = envName("SCRATCH");
  expect(commandEnv({ [name]: "x", PATH: "/bin" })).toEqual({ PATH: "/bin" });
});

test("the end of a long output, and that it was cut", async () => {
  const dir = await mkdtemp(join(tmpdir(), "host-run-"));
  const path = join(dir, "o");
  await writeFile(path, `${"é".repeat(100_000)}END`);
  const { text, cut } = await readOutputEnd(path);
  expect(cut).toBe(true);
  expect(text).toHaveLength(OUTPUT_SHOWN);
  expect(text.endsWith("éEND")).toBe(true);
  expect(text).not.toContain("\ufffd");
  expect(await readOutputEnd(join(dir, "none"))).toEqual({
    text: "",
    cut: false,
  });
});

test("a click never opens it", async () => {
  await worktreeDbScenario(async (tx) => {
    const out = await clickApprove(tx, hostRun, { command: "id", cwd: "/" });
    expect(out.kind).toBe("refused");
    expect(out.level).toBe("signed");
  });
});
