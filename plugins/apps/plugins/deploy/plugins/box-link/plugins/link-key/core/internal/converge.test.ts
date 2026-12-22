import { describe, expect, test } from "bun:test";
import { linkAccessConvergeSh, linkKeyLine, linkPorts } from "./converge";

const KEY =
  "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeKeyForTests equin-link-srv-1";

async function bashSyntax(
  source: string,
): Promise<{ code: number; stderr: string }> {
  const proc = Bun.spawn(["bash", "-n"], { stdin: "pipe", stderr: "pipe" });
  void proc.stdin.write(source);
  void proc.stdin.end();
  const [stderr, code] = await Promise.all([
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { code, stderr };
}

describe("linkKeyLine", () => {
  test("forwards only to each port, listens nowhere, runs no command", () => {
    expect(linkKeyLine(KEY, [9101, 9100, 9101])).toBe(
      `restrict,port-forwarding,permitopen="127.0.0.1:9100",permitopen="127.0.0.1:9101",permitlisten="127.0.0.1:1",command="/bin/false" ${KEY}`,
    );
  });

  test("refuses no port, a non-port, and a key that is not one ed25519 line", () => {
    expect(() => linkKeyLine(KEY, [])).toThrow();
    expect(() => linkKeyLine(KEY, [0])).toThrow();
    expect(() => linkKeyLine(KEY, [70_000])).toThrow();
    expect(() => linkKeyLine(`${KEY}\nssh-ed25519 AAAA x`, [9100])).toThrow();
    expect(() => linkKeyLine('ssh-ed25519 AAAA a"b', [9100])).toThrow();
    expect(() => linkKeyLine("ssh-rsa AAAA x", [9100])).toThrow();
  });

  test("linkPorts sorts and dedupes, so the same set is the same line", () => {
    expect(linkPorts([9102, 9100, 9102])).toEqual([9100, 9102]);
  });
});

describe("the converge step", () => {
  test("parses as bash", async () => {
    const source = `put() { :; }\nstaged() { :; }\n${linkAccessConvergeSh({ publicKey: KEY, loopbackPorts: [9100, 9101] })}`;
    expect(await bashSyntax(source)).toEqual({ code: 0, stderr: "" });
  });

  test("installs the account with no shell and the key line, root-owned", () => {
    const sh = linkAccessConvergeSh({ publicKey: KEY, loopbackPorts: [9100] });
    expect(sh).toContain("--shell '/usr/sbin/nologin' equin-link");
    expect(sh).toContain(
      `'restrict,port-forwarding,permitopen="127.0.0.1:9100",permitlisten="127.0.0.1:1",command="/bin/false" ${KEY}'`,
    );
    expect(sh).toContain('put "$LINK_HOME/.ssh/authorized_keys" 644 root:root');
  });
});
