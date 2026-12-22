import { describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serviceAccountSh } from "./service-account";

const account = {
  name: "equin-test",
  home: { path: "/home/equin-test", create: true },
  shell: "/bin/bash",
  login: "ssh-key",
} as const;

/** Run the script with the system commands replaced by recorders. */
async function run(box: {
  exists: boolean;
  masked: boolean;
  running: boolean;
}) {
  const bin = mkdtempSync(join(tmpdir(), "service-account-"));
  const stub = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  stub(
    "id",
    `[ -e "${bin}/made" ] || ${String(box.exists)} || exit 1; echo 997`,
  );
  stub("useradd", `touch "${bin}/made"; echo "RAN useradd $*"`);
  stub("usermod", 'echo "RAN usermod $*"');
  stub("getent", `echo 'equin-test:${box.exists ? "*" : "!"}:1::::::'`);
  stub("readlink", box.masked ? "echo /dev/null" : "exit 1");
  stub(
    "systemctl",
    `if [ "$1" = is-active ]; then ${String(box.running)}; else echo "RAN systemctl $*"; fi`,
  );
  const proc = Bun.spawn(
    ["bash", "-c", `set -Eeuo pipefail\n${serviceAccountSh(account)}`],
    {
      env: { PATH: `${bin}:/usr/bin:/bin` },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const out = await new Response(proc.stdout).text();
  expect(await proc.exited).toBe(0);
  return out.split("\n").filter((l) => l.startsWith("RAN "));
}

describe("serviceAccountSh", () => {
  test("a new account: created, no password, no service manager", async () => {
    expect(await run({ exists: false, masked: false, running: false })).toEqual(
      [
        "RAN useradd --system --create-home --home-dir /home/equin-test --shell /bin/bash equin-test",
        "RAN usermod -p * equin-test",
        "RAN systemctl mask --quiet user@997.service",
      ],
    );
  });

  test("an account from before: masked, its running manager stopped", async () => {
    expect(await run({ exists: true, masked: false, running: true })).toEqual([
      "RAN systemctl mask --quiet user@997.service",
      "RAN systemctl stop user@997.service",
    ]);
  });

  test("changes nothing the second time", async () => {
    expect(await run({ exists: true, masked: true, running: false })).toEqual(
      [],
    );
  });

  test("refuses a name that is not one", () => {
    expect(() => serviceAccountSh({ ...account, name: "a; rm" })).toThrow(
      "not a Linux user name",
    );
  });
});
