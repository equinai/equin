import { describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { HOME_DIR } from "@plugins/infra/plugins/paths/plugins/data-root-layout/core";
import { confinement, spawnConfined } from "./confined";

// Real confined runs: what the profile text says is only worth what the
// kernel enforces. Skipped where the host cannot confine (Linux, or a test
// run that is itself sandboxed).
const host = await confinement();
const which = (name: string): string => {
  const path = Bun.which(name);
  if (path === null) throw new Error(`no ${name} on PATH`);
  return path;
};
const SH = which("sh");
const NC = which("nc");
const TRUE = which("true");
const confined = host.kind === "sandbox-exec" ? describe : describe.skip;

confined("spawnConfined", () => {
  async function run(script: string) {
    const workDir = await mkdtemp(join(tmpdir(), "confined-test-"));
    try {
      const result = await spawnConfined([SH, "-c", script], {
        readOnly: [dirname(SH)],
        workDir,
        timeoutMs: 30_000,
      });
      return { result, workDir };
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  }

  test("writes inside its work folder, with HOME and TMPDIR there", async () => {
    const { result, workDir } = await run(
      'echo hi > out.txt && cat out.txt && echo "$HOME" && echo "$TMPDIR"',
    );
    expect(result.exitCode).toBe(0);
    const [content, home, tmp] = result.stdout.trim().split("\n");
    expect(content).toBe("hi");
    expect(home?.endsWith("/home")).toBe(true);
    expect(tmp?.endsWith("/tmp")).toBe(true);
    expect(home).toContain(workDir.replace(/^\/tmp|^\/var/, ""));
  });

  test("inherits nothing of the parent's environment", async () => {
    process.env.CONFINED_TEST_SECRET = "leak";
    try {
      const { result } = await run('echo "[$CONFINED_TEST_SECRET]"');
      expect(result.stdout.trim()).toBe("[]");
    } finally {
      delete process.env.CONFINED_TEST_SECRET;
    }
  });

  test("cannot write outside its work folder", async () => {
    const outside = join(tmpdir(), `confined-escape-${process.pid}`);
    const { result } = await run(`echo x > '${outside}'`);
    expect(result.exitCode).not.toBe(0);
    expect(await Bun.file(outside).exists()).toBe(false);
  });

  test("cannot read a file under the user's home", async () => {
    const secret = join(HOME_DIR, `.confined-test-${process.pid}`);
    await writeFile(secret, "secret");
    try {
      const { result } = await run(`cat '${secret}'`);
      expect(result.exitCode).not.toBe(0);
      expect(result.stdout).not.toContain("secret");
    } finally {
      await rm(secret, { force: true });
    }
  });

  test("cannot reach the network", async () => {
    // A listener of ours on loopback: reachable by any unconfined process of
    // this machine, so a refused connect is the confinement's doing.
    let connections = 0;
    const listener = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        open() {
          connections += 1;
        },
        data() {},
      },
    });
    const workDir = await mkdtemp(join(tmpdir(), "confined-test-"));
    try {
      const result = await spawnConfined(
        [NC, "-z", "-w", "2", "127.0.0.1", String(listener.port)],
        { readOnly: [dirname(NC)], workDir, timeoutMs: 30_000 },
      );
      expect(result.exitCode).not.toBe(0);
      expect(connections).toBe(0);
    } finally {
      listener.stop(true);
      await rm(workDir, { recursive: true, force: true });
    }
  });

  test("refuses a program outside every readOnly path", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "confined-test-"));
    try {
      await expect(
        spawnConfined([TRUE], {
          readOnly: [workDir],
          workDir,
          timeoutMs: 30_000,
        }),
      ).rejects.toThrow("outside every readOnly path");
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });
});
