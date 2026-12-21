/**
 * The agent-run lifecycle against the real OpenSSH tools (ssh-agent, ssh-add,
 * ssh-keygen — present on macOS and every Linux with an ssh client), over a
 * throwaway key and a temp root. No server is contacted.
 */
import { afterAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { asAppPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import { isProcessAlive } from "@plugins/packages/plugins/process-alive/core";
import { spawnExpectOk } from "@plugins/infra/plugins/spawn/core";
import { createAgentRuns, type AgentRunAudit } from "./agent-runs";

// Short, for macOS's 104-byte socket path.
const base = mkdtempSync("/tmp/sar-test-");
afterAll(() => rmSync(base, { recursive: true, force: true }));

async function throwawayKey(): Promise<{
  privateKey: string;
  publicKey: string;
}> {
  const path = join(base, `k${Math.random().toString(16).slice(2, 8)}`);
  await spawnExpectOk(
    ["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-C", "", "-f", path],
    { timeoutMs: 10_000 },
  );
  return {
    privateKey: readFileSync(path, "utf8"),
    publicKey: readFileSync(`${path}.pub`, "utf8").trim(),
  };
}

function runs() {
  const audit: AgentRunAudit[] = [];
  const root = join(base, `r${Math.random().toString(16).slice(2, 8)}`);
  return {
    audit,
    root,
    table: createAgentRuns({
      root: async () => asAppPath(root),
      audit: async (line) => {
        audit.push(line);
      },
    }),
  };
}

describe("an agent run", () => {
  test("holds exactly the key it was opened with, and its close ends the agent and the dir", async () => {
    const key = await throwawayKey();
    const { table, audit } = runs();
    const run = await table.open({
      caller: "main",
      namespace: "deploy-ssh",
      key: "srv-1",
      purpose: "a test",
      ttlMs: 60_000,
      privateKey: key.privateKey,
    });
    expect(run.runId).toMatch(/^sar-[0-9a-f]{16}$/);
    // The same key: type and base64 (the comment is the agent's, "(stdin)").
    expect(run.publicKey.split(" ").slice(0, 2)).toEqual(
      key.publicKey.split(" ").slice(0, 2),
    );
    expect(existsSync(run.socketPath)).toBe(true);
    expect(isProcessAlive(run.agentPid)).toBe(true);
    // The key's bytes are nowhere in the run dir.
    const dir = join(run.socketPath, "..");
    for (const name of ["agent.pid", "ssh-add.err"]) {
      const text = readFileSync(join(dir, name), "utf8");
      expect(text).not.toContain("PRIVATE KEY");
    }
    expect(audit).toMatchObject([
      { event: "open", caller: "main", purpose: "a test", key: "srv-1" },
    ]);
    expect(JSON.stringify(audit)).not.toContain("PRIVATE KEY");

    expect(await table.close("main", run.runId)).toBe("closed");
    expect(existsSync(dir)).toBe(false);
    expect(await table.close("main", run.runId)).toBe("gone");
    expect(audit.at(-1)).toMatchObject({ event: "end", how: "closed" });
    await Bun.sleep(200);
    expect(isProcessAlive(run.agentPid)).toBe(false);
  });

  test("a run whose socket is gone signals nothing at its end (its pid may be another process's now)", async () => {
    const key = await throwawayKey();
    const { table } = runs();
    const run = await table.open({
      caller: "main",
      namespace: "deploy-ssh",
      key: "srv-1",
      purpose: "a test",
      ttlMs: 60_000,
      privateKey: key.privateKey,
    });
    rmSync(run.socketPath);
    expect(await table.close("main", run.runId)).toBe("closed");
    await Bun.sleep(200);
    // Not this run's agent any more by the check central makes, so untouched.
    expect(isProcessAlive(run.agentPid)).toBe(true);
    process.kill(run.agentPid, "SIGTERM");
  });

  test("an agent its opener already ended closes cleanly", async () => {
    const key = await throwawayKey();
    const { table } = runs();
    const run = await table.open({
      caller: "main",
      namespace: "deploy-ssh",
      key: "srv-1",
      purpose: "a test",
      ttlMs: 60_000,
      privateKey: key.privateKey,
    });
    process.kill(run.agentPid, "SIGTERM");
    await Bun.sleep(200);
    expect(await table.close("main", run.runId)).toBe("closed");
    expect(existsSync(join(run.socketPath, ".."))).toBe(false);
  });

  test("only its opener closes it", async () => {
    const key = await throwawayKey();
    const { table } = runs();
    const run = await table.open({
      caller: "main",
      namespace: "deploy-ssh",
      key: "srv-1",
      purpose: "a test",
      ttlMs: 60_000,
      privateKey: key.privateKey,
    });
    await expect(table.close("att-1-abc", run.runId)).rejects.toThrow(
      /may not close/,
    );
    expect(await table.close("main", run.runId)).toBe("closed");
  });

  test("a key ssh-add refuses fails the open loudly and leaves nothing", async () => {
    const { table, root } = runs();
    await expect(
      table.open({
        caller: "main",
        namespace: "deploy-ssh",
        key: "srv-1",
        purpose: "a test",
        ttlMs: 60_000,
        privateKey: "not a key",
      }),
    ).rejects.toThrow(/ssh-add could not load the key/);
    await Bun.sleep(300);
    expect(table.size()).toBe(0);
    expect(existsSync(root) ? readdirSync(root) : []).toEqual([]);
  });

  test("ends at its ttl", async () => {
    const key = await throwawayKey();
    const { table, audit } = runs();
    const run = await table.open({
      caller: "main",
      namespace: "deploy-ssh",
      key: "srv-1",
      purpose: "a test",
      ttlMs: 1_000,
      privateKey: key.privateKey,
    });
    await Bun.sleep(1_500);
    expect(table.size()).toBe(0);
    expect(audit.at(-1)).toMatchObject({
      event: "end",
      how: "expired",
      runId: run.runId,
    });
    expect(existsSync(run.socketPath)).toBe(false);
  });

  test("a ttl past central's cap is refused", async () => {
    const { table } = runs();
    await expect(
      table.open({
        caller: "main",
        namespace: "deploy-ssh",
        key: "srv-1",
        purpose: "a test",
        ttlMs: 3 * 60 * 60_000,
        privateKey: "x",
      }),
    ).rejects.toThrow(/lives 1 ms to/);
  });

  test("the boot sweep removes a previous central's runs and ends their agents", async () => {
    const key = await throwawayKey();
    const { table, root } = runs();
    const run = await table.open({
      caller: "main",
      namespace: "deploy-ssh",
      key: "srv-1",
      purpose: "a test",
      ttlMs: 60_000,
      privateKey: key.privateKey,
    });
    // A new central over the same root: it knows none of the runs.
    const audit: AgentRunAudit[] = [];
    const next = createAgentRuns({
      root: async () => asAppPath(root),
      audit: async (line) => {
        audit.push(line);
      },
    });
    expect(await next.sweep()).toBe(1);
    expect(existsSync(join(run.socketPath, ".."))).toBe(false);
    expect(audit).toMatchObject([
      { event: "end", how: "swept", runId: run.runId },
    ]);
    await Bun.sleep(200);
    if (process.platform === "darwin")
      expect(isProcessAlive(run.agentPid)).toBe(false);
    expect(await table.close("main", run.runId)).toBe("closed");
  });
});
