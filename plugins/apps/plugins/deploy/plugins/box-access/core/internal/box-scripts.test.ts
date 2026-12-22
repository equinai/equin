import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  inspectAccessConvergeSh,
  inspectRunScript,
  inspectRunSh,
  inspectSandboxScript,
  inspectSelfTestSh,
  inspectShellScript,
  inspectSqlScript,
} from "./box-scripts";
import { windowRunSh } from "./window-scripts";
import { LEGACY_IDS } from "@plugins/framework/plugins/product-name/core";

const postgres = { superuser: LEGACY_IDS.pgUser, port: 5433 };
const KEY =
  "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeKeyForTests equin-inspect-srv-1";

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

describe("the box scripts parse as bash", () => {
  test("inspect-shell, inspect-sql, the converge step and the self-test", async () => {
    for (const source of [
      inspectShellScript(),
      inspectSqlScript({ installRoot: "/srv/equin", postgres }),
      `${"put() { :; }\nstaged() { :; }\n"}${inspectAccessConvergeSh({ publicKey: KEY, installRoot: "/srv/equin", postgres })}`,
      inspectSelfTestSh({ postgres }),
      inspectSandboxScript(),
      inspectRunScript(),
    ]) {
      expect(await bashSyntax(source)).toEqual({ code: 0, stderr: "" });
    }
  });
});

describe("inspectAccessConvergeSh", () => {
  test("installs the key behind restrict and the forced command, root-owned", () => {
    const sh = inspectAccessConvergeSh({
      publicKey: KEY,
      installRoot: "/srv/equin",
      postgres,
    });
    expect(sh).toContain(
      `'restrict,command="/usr/local/lib/equin/inspect-shell" ${KEY}'`,
    );
    expect(sh).toContain(
      'put "$INSPECT_HOME/.ssh/authorized_keys" 644 root:root',
    );
    expect(sh).toContain("visudo -cqf");
    expect(sh).toContain("NOPASSWD: /usr/local/lib/equin/inspect-sql $C");
    // runuser'd tools (find) fail when they cannot return to converge's /root.
    expect(sh.indexOf("\ncd /\n")).toBeGreaterThan(-1);
    expect(sh.indexOf("\ncd /\n")).toBeLessThan(sh.indexOf("runuser -u"));
  });
  test("refuses anything but one ed25519 line (it lands in authorized_keys)", () => {
    for (const publicKey of [
      `${KEY}\nssh-ed25519 AAAA other`,
      'command="sh" ssh-ed25519 AAAA',
      "ssh-rsa AAAA",
    ]) {
      expect(() =>
        inspectAccessConvergeSh({
          publicKey,
          installRoot: "/srv/equin",
          postgres,
        }),
      ).toThrow("not one ssh-ed25519 line");
    }
  });
});

describe("inspect-sql", () => {
  test("connects as the read-only role, never with stdin interpolated into argv", () => {
    const sh = inspectSqlScript({ installRoot: "/srv/equin", postgres });
    expect(sh).toContain('-U equin_inspect -d "$C"');
    expect(sh).toContain("GRANT pg_read_all_data TO equin_inspect;");
    expect(sh).toContain("SET default_transaction_read_only = 'on';");
    expect(sh).toContain('REVOKE TEMPORARY ON DATABASE :"db" FROM PUBLIC;');
  });
});

describe("the run id (inspectRunSh)", () => {
  const SHELL_ARGV = [
    "/bin/bash",
    "--noprofile",
    "--norc",
    "/usr/local/lib/equin/inspect-shell",
  ];
  /** A fake /proc: each process its stat (ppid, start time), status (uid) and cmdline. */
  async function fakeProc(
    procs: {
      pid: number;
      ppid: number;
      uid: number;
      argv: string[];
      start: number;
    }[],
  ): Promise<string> {
    const { mkdtemp, mkdir, writeFile } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const root = await mkdtemp(join(tmpdir(), "fake-proc-"));
    await mkdir(join(root, "sys/kernel/random"), { recursive: true });
    await writeFile(join(root, "sys/kernel/random/boot_id"), "boot-1\n");
    for (const p of procs) {
      const dir = join(root, String(p.pid));
      await mkdir(dir);
      // Fields 3… of stat; the comm holds ") " to prove the parse takes the last one.
      const rest = [
        "S",
        p.ppid,
        ...Array.from({ length: 17 }, () => 0),
        p.start,
        0,
      ];
      await writeFile(join(dir, "stat"), `${p.pid} (x) y) ${rest.join(" ")}\n`);
      await writeFile(
        join(dir, "status"),
        `Name:\tx\nUid:\t${p.uid}\t${p.uid}\t${p.uid}\t${p.uid}\n`,
      );
      await writeFile(join(dir, "cmdline"), `${p.argv.join("\0")}\0`);
    }
    return root;
  }
  async function runAbove(
    proc: string,
    pid: number,
    uid: number,
  ): Promise<string> {
    const p = Bun.spawn(
      [
        "bash",
        "-c",
        `PROC=${proc}\n${inspectRunSh()}\ninspect_run_above ${pid} ${uid}`,
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    const [out, code] = await Promise.all([
      new Response(p.stdout).text(),
      p.exited,
    ]);
    expect(code).toBe(0);
    return out;
  }

  let proc = "";
  beforeAll(async () => {
    proc = await fakeProc([
      { pid: 10, ppid: 1, uid: 995, argv: SHELL_ARGV, start: 4242 },
      { pid: 11, ppid: 10, uid: 995, argv: ["timeout", "120"], start: 4250 },
      { pid: 12, ppid: 11, uid: 995, argv: ["bash", "-c", "x"], start: 4251 },
      { pid: 13, ppid: 12, uid: 0, argv: ["sudo", "-n"], start: 4252 },
      { pid: 20, ppid: 1, uid: 1001, argv: SHELL_ARGV, start: 1 },
      { pid: 21, ppid: 20, uid: 995, argv: ["bash", "-c", "x"], start: 2 },
      { pid: 22, ppid: 1, uid: 995, argv: [...SHELL_ARGV, "extra"], start: 3 },
    ]);
  });
  afterAll(async () => {
    const { rm } = await import("node:fs/promises");
    await rm(proc, { recursive: true, force: true });
  });

  test("site-sql finds the window-shell of root or the site's account above it (the outermost of its subshells)", async () => {
    const WIN = [
      "/bin/bash",
      "--noprofile",
      "--norc",
      "/usr/local/lib/equin/window-shell",
    ];
    const win = await fakeProc([
      // Tier 2: window-shell as the site account (980) → bash → sudo → site-sql.
      { pid: 30, ppid: 1, uid: 980, argv: [...WIN, "2", "website"], start: 77 },
      // A forked subshell of window-shell (same cmdline and uid): the run is still window-shell's own.
      {
        pid: 35,
        ppid: 30,
        uid: 980,
        argv: [...WIN, "2", "website"],
        start: 77,
      },
      { pid: 31, ppid: 35, uid: 980, argv: ["bash", "/tmp/cmd"], start: 78 },
      {
        pid: 32,
        ppid: 31,
        uid: 0,
        argv: ["sudo", "-n", "-u", "svc-website"],
        start: 79,
      },
      // Tier 3: window-shell as root.
      { pid: 40, ppid: 1, uid: 0, argv: [...WIN, "3"], start: 88 },
      {
        pid: 41,
        ppid: 40,
        uid: 0,
        argv: ["sudo", "-u", "svc-website"],
        start: 89,
      },
      // A lookalike window-shell run by another site's account (981).
      { pid: 50, ppid: 1, uid: 981, argv: [...WIN, "2", "blog"], start: 99 },
      { pid: 51, ppid: 50, uid: 0, argv: ["sudo"], start: 100 },
    ]);
    const above = async (pid: number, siteUid: string): Promise<string> => {
      const p = Bun.spawn(
        [
          "bash",
          "-c",
          `PROC=${win}\n${windowRunSh()}\nwindow_run_above ${pid} '${siteUid}'`,
        ],
        { stdout: "pipe", stderr: "pipe" },
      );
      const [out, code] = await Promise.all([
        new Response(p.stdout).text(),
        p.exited,
      ]);
      expect(code).toBe(0);
      return out;
    };
    try {
      expect(await above(32, "980")).toBe("boot-1-30-77");
      expect(await above(41, "980")).toBe("boot-1-40-88");
      expect(await above(51, "980")).toBe("none");
      // No site account on the box: only root's window-shell counts.
      expect(await above(32, "")).toBe("none");
    } finally {
      const { rm } = await import("node:fs/promises");
      await rm(win, { recursive: true, force: true });
    }
  });

  test("inspect-sql finds the nearest inspect-shell of the inspect account above it", async () => {
    expect(await runAbove(proc, 13, 995)).toBe("boot-1-10-4242");
  });

  test("none when no ancestor is the account's inspect-shell (a detached process, a lookalike of another uid)", async () => {
    expect(await runAbove(proc, 21, 995)).toBe("none");
    expect(await runAbove(proc, 22, 995)).toBe("none");
    expect(await runAbove(proc, 99, 995)).toBe("none");
  });

  test("inspect-shell and inspect-sql both carry it, the SQL journaled before the backslash check", () => {
    const shell = inspectShellScript();
    expect(shell).toContain('run="$(inspect_run_id $$)"');
    expect(shell).toContain("INSPECT_RUN=$run");
    expect(shell).toContain(
      "'/bin/bash' '--noprofile' '--norc' '/usr/local/lib/equin/inspect-shell'",
    );
    const sql = inspectSqlScript({ installRoot: "/srv/equin", postgres });
    expect(sql).toContain('inspect_run_above "$PPID"');
    expect(sql.indexOf("INSPECT_SQL_B64=")).toBeGreaterThan(-1);
    expect(sql.indexOf("INSPECT_SQL_B64=")).toBeLessThan(
      sql.indexOf("a backslash is refused"),
    );
    expect(sql.indexOf("INSPECT_SQL_B64=")).toBeLessThan(
      sql.indexOf('-c "$sql"'),
    );
  });
});

describe("the command sandbox (inspect-sandbox, inspect-run)", () => {
  test("inspect-shell journals the start, then execs into the sandbox (no command runs in the login session)", () => {
    const shell = inspectShellScript();
    expect(shell).toContain(
      'exec sudo -n /usr/local/lib/equin/inspect-sandbox "$run" "$conv" "$b64"',
    );
    expect(shell.indexOf("INSPECT_COMMAND_B64=$b64")).toBeLessThan(
      shell.indexOf("exec sudo -n"),
    );
    expect(shell).not.toContain('bash -c "$cmd"');
    expect(shell).not.toContain("mktemp");
  });

  test("the unit sees the system read-only, its own /tmp, no /dev/shm, no user bus, in the account's slice", () => {
    const sh = inspectSandboxScript();
    for (const p of [
      "-p 'ProtectSystem=strict'",
      "-p 'PrivateTmp=yes'",
      "-p 'ReadOnlyPaths=-/dev/shm -/dev/mqueue'",
      "-p 'InaccessiblePaths=-/run/user'",
      "-p 'RemoveIPC=yes'",
      "-p 'LimitCORE=1'",
      "--uid=equin-inspect-cmd --gid=equin-inspect-cmd",
      '--unit="equin-inspect-run-$run"',
      '--slice="user-$INSPECT_UID.slice"',
      "/bin/bash --noprofile --norc /usr/local/lib/equin/inspect-run",
    ])
      expect(sh).toContain(p);
    // Nothing that implies NoNewPrivileges: sudo … inspect-sql runs inside.
    expect(sh).not.toMatch(
      /NoNewPrivileges|PrivateDevices|SystemCallFilter|ProtectKernel|RestrictSUIDSGID/,
    );
  });

  test("inspect-sandbox trusts no argument: the run is its caller's, from a login session only", () => {
    const sh = inspectSandboxScript();
    expect(sh).toContain(`[ "\${SUDO_UID-}" = "$INSPECT_UID" ]`);
    expect(sh).toContain('[ "$(inspect_run_id "$pid")" != "$run" ]');
    expect(sh).toContain(
      "(session-[0-9]+\\.scope|equin-inspect-selftest-[0-9]+\\.service)$",
    );
  });

  test("inspect-run runs the command under its bounds, then the end entry and the trailer", () => {
    const sh = inspectRunScript();
    expect(sh).toContain("equin-inspect-run-$run\\.service");
    expect(sh).toContain(
      'timeout --kill-after=5 "$TIMEOUT_SEC" bash -c "$cmd"',
    );
    expect(sh.indexOf('bash -c "$cmd"')).toBeLessThan(
      sh.indexOf("INSPECT_EXIT=$rc"),
    );
    expect(sh).toContain("@@equin-inspect-exit ");
  });

  test("inspect-sql opens its lock for reading and takes the run from its sandbox unit first", () => {
    const sql = inspectSqlScript({ installRoot: "/srv/equin", postgres });
    expect(sql).toContain('exec 9<"$lock"');
    expect(sql).not.toContain("exec 9>");
    expect(sql).toContain(
      'run="$(inspect_run_of_unit "$inspect_uid")" || run="$(inspect_run_above "$PPID" "$inspect_uid")"',
    );
  });

  test("the run of a sandbox unit, read from the cgroup root names (never a user manager's or a session's)", async () => {
    const { mkdtemp, mkdir, writeFile, rm } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const root = await mkdtemp(join(tmpdir(), "fake-cg-"));
    try {
      await mkdir(join(root, "self"));
      const of = async (
        cgroup: string,
      ): Promise<{ out: string; code: number }> => {
        await writeFile(join(root, "self/cgroup"), `0::${cgroup}\n`);
        const p = Bun.spawn(
          [
            "bash",
            "-c",
            `PROC=${root}\n${inspectRunSh()}\ninspect_run_of_unit 995`,
          ],
          { stdout: "pipe", stderr: "pipe" },
        );
        const [out, code] = await Promise.all([
          new Response(p.stdout).text(),
          p.exited,
        ]);
        return { out, code };
      };
      expect(
        await of(
          "/user.slice/user-995.slice/equin-inspect-run-ab-cd-10-4242.service",
        ),
      ).toEqual({ out: "ab-cd-10-4242", code: 0 });
      expect(
        (
          await of(
            "/user.slice/user-995.slice/user@995.service/app.slice/equin-inspect-run-ab-10-1.service",
          )
        ).code,
      ).toBe(1);
      expect(
        (await of("/user.slice/user-995.slice/session-3.scope")).code,
      ).toBe(1);
      expect(
        (
          await of(
            "/user.slice/user-996.slice/equin-inspect-run-ab-10-1.service",
          )
        ).code,
      ).toBe(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("converge installs the sandbox, its command account and sudoers lines, and the lock; the self-test probes it", () => {
    const sh = inspectAccessConvergeSh({
      publicKey: KEY,
      installRoot: "/srv/equin",
      postgres,
    });
    expect(sh).toContain("NOPASSWD: /usr/local/lib/equin/inspect-sandbox *");
    expect(sh).toContain('SANDBOX_SUDOERS="/etc/sudoers.d/equin-inspect"');
    expect(sh).toContain("INSPECT_CMD_USER='equin-inspect-cmd'");
    expect(sh).toContain(
      '"$INSPECT_CMD_USER ALL=($RUN_USER) NOPASSWD: /usr/local/lib/equin/inspect-sql $C"',
    );
    expect(sh).toContain('"user:$INSPECT_CMD_USER:--x" "$DATA_DIR"');
    // Nothing runs under an account's service manager: the only mention turns it off.
    expect(sh.match(/user@.*/g)).toEqual([
      'user@$(id -u equin-inspect).service"',
      'user@$(id -u equin-inspect-cmd).service"',
    ]);
    expect(sh).toContain(
      'runuser -u "$RUN_USER" -- touch "$DATA_DIR/inspect-sql.lock"',
    );
    const self = inspectSelfTestSh({ postgres });
    expect(self).toContain("echo private-tmp-writable");
    // The self-test's own command-account probes run sandboxed too, and a
    // probe cut short is never a pass.
    expect(self).toContain(`sandbox=(-p 'ProtectSystem=strict'`);
    expect(self).toContain("grep -qx probe-done");
    expect(self).toContain("for r in /proc/[0-9]*/root;");
    expect(self).toContain('-name "$sandbox_mark"');
    expect(self).toContain("could write $leak from a command's sandbox");
  });
});
