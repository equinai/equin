import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnCaptured } from "@plugins/infra/plugins/spawn/core";
import { stdinRefusal, verifiedInputCommand } from "./verified-input";

const bytes = (text: string) => new TextEncoder().encode(text);
const scratch = mkdtempSync(join(tmpdir(), "verified-input-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** Run the script as `window-shell` does: bash, the bytes that arrived on stdin. */
const runScript = (script: string, arrived: Uint8Array) =>
  spawnCaptured(["bash", "-c", script], {
    timeoutMs: 20_000,
    stdin: arrived,
    env: { ...process.env, TMPDIR: scratch },
  });

describe("stdinRefusal", () => {
  test("only tier 3 takes input, and only piped", () => {
    expect(stdinRefusal(1, "cat", false)).toContain("--tier 3 only");
    expect(stdinRefusal(2, "cat", false)).toContain("--tier 3 only");
    expect(stdinRefusal(3, "cat", true)).toContain("terminal");
    expect(stdinRefusal(3, "cat", false)).toBeNull();
    expect(stdinRefusal(3, " \n", false)).toContain("empty");
  });
});

describe("verifiedInputCommand", () => {
  test("the command reads the exact bytes and its exit code is the script's", async () => {
    const input = new Uint8Array([0, 255, 10, 13, 0, 39, 10]);
    const r = await runScript(
      verifiedInputCommand(
        `od -An -tu1 | tr -s ' '; echo "it's \$0"; exit 7`,
        input,
      ),
      input,
    );
    expect(r.stdout).toContain("0 255 10 13 0 39 10");
    expect(r.stdout).toContain("it's bash");
    expect(r.exitCode).toBe(7);
    expect(readdirSync(scratch)).toEqual([]);
  });

  test("a command that starts with a dash is a command, not bash's options", async () => {
    const r = await runScript(
      verifiedInputCommand("-x; exit 9", bytes("i")),
      bytes("i"),
    );
    expect(r.stderr).toContain("-x: command not found");
    expect(r.exitCode).toBe(9);
  });

  test("a command stopped by a signal leaves no input behind", async () => {
    const r = await runScript(
      verifiedInputCommand("kill -TERM $$; sleep 5", bytes("i")),
      bytes("i"),
    );
    expect(r.signalCode).toBe("SIGTERM");
    expect(readdirSync(scratch)).toEqual([]);
  });

  test("stopped while the input still arrives, it leaves none behind either", async () => {
    // A writer that sends a part and stays open, as a stalled upload does.
    const script = verifiedInputCommand("echo RAN", bytes("whole"));
    const proc = Bun.spawn(["bash", "-c", script], {
      stdin: "pipe",
      stdout: "pipe",
      stderr: "ignore",
      detached: true,
      env: { ...process.env, TMPDIR: scratch },
    });
    void proc.stdin.write("who");
    void proc.stdin.flush();
    while (readdirSync(scratch).length === 0) await Bun.sleep(10);
    // The whole group, as `timeout` signals it on the box.
    process.kill(-proc.pid, "SIGTERM");
    await proc.exited;
    expect(await new Response(proc.stdout).text()).toBe("");
    expect(readdirSync(scratch)).toEqual([]);
  });

  test("other bytes than the ones hashed run nothing", async () => {
    const script = verifiedInputCommand("echo RAN", bytes("whole input"));
    for (const arrived of ["whole inp", "", "other input"]) {
      const r = await runScript(script, bytes(arrived));
      expect(r.stdout).toBe("");
      expect(r.exitCode).toBe(1);
      expect(r.stderr).toContain("the command did not run");
    }
    expect(readdirSync(scratch)).toEqual([]);
  });
});
