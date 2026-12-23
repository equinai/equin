import { expect, test } from "bun:test";
import { insideOsSandbox, runsOutsideOsSandbox } from "./os-sandbox";

const darwin = process.platform === "darwin";
const probe = `import { insideOsSandbox } from ${JSON.stringify(import.meta.dir + "/os-sandbox.ts")}; console.log(insideOsSandbox());`;

async function run(argv: string[]) {
  const p = Bun.spawn(argv, { stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([
    new Response(p.stdout).text(),
    new Response(p.stderr).text(),
    p.exited,
  ]);
  return { out: out.trim(), err, code };
}

test.skipIf(!darwin)("a child reads what this process reads", async () => {
  const plain = await run([process.execPath, "-e", probe]);
  expect(plain).toMatchObject({ code: 0, out: String(insideOsSandbox()) });
});

test.skipIf(!darwin)(
  "runsOutsideOsSandbox answers for another process",
  async () => {
    // launchd is never confined, and a child is confined as its parent is.
    expect(runsOutsideOsSandbox(1)).toBe(true);
    const child = Bun.spawn(["/bin/sleep", "30"]);
    try {
      expect(runsOutsideOsSandbox(child.pid)).toBe(!insideOsSandbox());
    } finally {
      child.kill();
      await child.exited;
    }
    expect(runsOutsideOsSandbox(child.pid)).toBe(false);
    expect(runsOutsideOsSandbox(999_999)).toBe(false);
  },
);

// `sandbox-exec` puts one command under a profile: the same kernel facility
// Claude Code's Bash sandbox uses. A sandbox cannot be nested, so inside one
// the child cannot be started: skipped there.
test.skipIf(!darwin || insideOsSandbox())(
  "a process under a Seatbelt profile reads as sandboxed",
  async () => {
    const sandboxExec = Bun.which("sandbox-exec");
    if (sandboxExec === null) throw new Error("no sandbox-exec on PATH");
    const confined = await run([
      sandboxExec,
      "-p",
      "(version 1)(allow default)",
      process.execPath,
      "-e",
      probe,
    ]);
    expect(confined).toMatchObject({ code: 0, out: "true" });
  },
);

test.skipIf(darwin)("elsewhere: never", () => {
  expect(insideOsSandbox()).toBe(false);
  expect(runsOutsideOsSandbox(process.pid)).toBe(true);
});
