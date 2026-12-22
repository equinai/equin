/**
 * The two credentials of a hermetic session: a private key file, or an agent
 * socket plus the public half of its one key. Pure: files in a scratch dir, no
 * ssh spawned.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  materializeHermetic,
  sandboxProxyOptions,
  type HermeticHandle,
} from "./session";
import type { SshEndpoint, SshTarget } from "./types";

const endpoint: SshEndpoint = {
  host: "box.example",
  port: 2222,
  user: "root",
  hostKey: {
    mode: "pinned",
    knownHostsLine: "[box.example]:2222 ssh-ed25519 AAAA",
  },
};
const PUBLIC = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIJpn (stdin)";

const handles: HermeticHandle[] = [];
afterEach(async () => {
  for (const h of handles.splice(0)) await h.dispose();
});

async function open(target: SshTarget): Promise<HermeticHandle> {
  const h = await materializeHermetic(target, { budgetMs: 15_000 });
  handles.push(h);
  return h;
}

function option(argv: readonly string[], keyword: string): string[] {
  const out: string[] = [];
  argv.forEach((a, i) => {
    if (a === "-o" && argv[i + 1]?.startsWith(`${keyword}=`))
      out.push(argv[i + 1]!.slice(keyword.length + 1));
  });
  return out;
}

function identityFile(argv: readonly string[]): string {
  const i = argv.indexOf("-i");
  expect(i).toBeGreaterThan(-1);
  return argv[i + 1]!;
}

test("only a dial inside the Agent Bash sandbox goes through its proxy", () => {
  const env = { SRT_SSH_PROXY_COMMAND: "exec nc" };
  expect(sandboxProxyOptions(false, env)).toEqual([]);
  expect(sandboxProxyOptions(true, {})).toEqual([]);
  expect(sandboxProxyOptions(true, env)).toEqual([
    "-o",
    `ProxyCommand=/bin/sh -c 'eval "$SRT_SSH_PROXY_COMMAND"' sh '%h' %p`,
  ]);
});

describe("a private key", () => {
  test("is the identity file, and no agent is consulted", async () => {
    const h = await open({ ...endpoint, privateKey: "KEY" });
    const argv = h.argv("ssh", [], ["--", h.host, "true"]);
    expect(option(argv, "IdentityAgent")).toEqual(["none"]);
    expect(option(argv, "IdentitiesOnly")).toEqual(["yes"]);
    const id = identityFile(argv);
    expect(id).toBe(join(h.dir, "id"));
    expect(readFileSync(id, "utf8")).toBe("KEY\n");
    expect(statSync(id).mode & 0o777).toBe(0o600);
  });
});

describe("an agent", () => {
  const agent = {
    socketPath: "/tmp/sa/sar-0123456789abcdef/a.sock",
    publicKey: PUBLIC,
  };

  test("names that socket alone and pins its one key by the public half", async () => {
    const h = await open({ ...endpoint, agent });
    const argv = h.argv("ssh", [], ["--", h.host, "true"]);
    expect(option(argv, "IdentityAgent")).toEqual([agent.socketPath]);
    expect(option(argv, "IdentitiesOnly")).toEqual(["yes"]);
    expect(argv.slice(1, 3)).toEqual(["-o", "BatchMode=yes"]);
    expect(argv).toContain("/dev/null");
    const id = identityFile(argv);
    expect(id).toBe(join(h.dir, "id.pub"));
    expect(readFileSync(id, "utf8")).toBe(`${PUBLIC}\n`);
    // No private key file is ever written for an agent credential.
    expect(existsSync(join(h.dir, "id"))).toBe(false);
  });

  test("scp gets the same option block", async () => {
    const h = await open({ ...endpoint, agent });
    const ssh = h.argv("ssh", [], []).slice(1);
    const scp = h.argv("scp", [], []).slice(1);
    expect(scp).toEqual(ssh);
  });

  test("a socket path ssh would expand is refused", async () => {
    for (const socketPath of [
      "~/a.sock",
      "/tmp/%h/a.sock",
      "/tmp/$" + "{X}/a",
      "rel/a.sock",
      "/tmp/a b",
    ]) {
      // bun:test: `rejects` is not awaited.
      await expect(
        materializeHermetic({
          ...endpoint,
          agent: { socketPath, publicKey: PUBLIC },
        }),
      ).rejects.toThrow(/IdentityAgent/);
    }
  });
});
