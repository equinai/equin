import { describe, expect, test } from "bun:test";
import { insideOsSandbox } from "@plugins/packages/plugins/os-sandbox/core";
import { canWriteOwnDarwinTier } from "@plugins/packages/plugins/spawn-priority/core/testing";
import {
  BACKGROUND_PRIORITY,
  demoteToBackground,
  listProcesses,
  processArgv,
  processArgv0,
  processPath,
  readProcessGroup,
  readProcessTable,
  schedulingPriority,
  type GroupProcess,
} from "./proc-table";

describe.if(process.platform === "darwin")("proc-table (macOS)", () => {
  test("listProcesses lists the whole machine, inside an OS sandbox too", async () => {
    const child = Bun.spawn(["/bin/sleep", "30"]);
    try {
      const list = listProcesses();
      if (list.kind !== "read") throw new Error(list.reason);
      const byPid = new Map(list.processes.map((p) => [p.pid, p]));
      expect(byPid.get(1)).toMatchObject({ ppid: 0, uid: 0, name: "launchd" });
      const listed = byPid.get(child.pid)!;
      expect(listed).toMatchObject({
        ppid: process.pid,
        uid: process.getuid!(),
        zombie: false,
      });
      expect(listed.startUs).toBeGreaterThan(1.7e15);
      expect(listed.startUs).toBeGreaterThanOrEqual(
        byPid.get(process.pid)!.startUs,
      );
    } finally {
      child.kill();
      await child.exited;
    }
  });

  test.if(insideOsSandbox())(
    "readProcessTable says it is sandboxed rather than answering a partial table",
    () => {
      expect(readProcessTable().kind).toBe("sandboxed");
    },
  );

  // Inside Claude Code's Bash sandbox there is no table to read (above).
  test.skipIf(insideOsSandbox())(
    "lists this process with its parent, priority and CPU time",
    () => {
      const table = readProcessTable();
      if (table.kind !== "read") throw new Error(table.reason);
      const self = table.processes.find((p) => p.pid === process.pid);
      expect(self).toBeDefined();
      expect(self!.ppid).toBe(process.ppid);
      expect(self!.uid).toBe(process.getuid!());
      expect(schedulingPriority(process.pid)).toBeGreaterThan(0);
      expect(self!.cpuNs).toBeGreaterThan(0);
      // The same identity as the list's.
      const list = listProcesses();
      if (list.kind !== "read") throw new Error(list.reason);
      expect(list.processes.find((p) => p.pid === process.pid)!.startUs).toBe(
        self!.startUs,
      );
    },
  );

  test("processPath names this process's executable, processArgv0 its argv[0]", () => {
    expect(processPath(process.pid)).toBe(process.execPath);
    expect(processArgv0(process.pid)).toBe(process.argv0);
  });

  test("processArgv is the whole command line", async () => {
    expect(processArgv(process.pid)?.[0]).toBe(process.argv0);
    const child = Bun.spawn(["/bin/sleep", "30"]);
    try {
      expect(processArgv(child.pid)).toEqual(["/bin/sleep", "30"]);
    } finally {
      child.kill();
      await child.exited;
    }
  });

  test("processArgv reads a command line longer than its first buffer whole", async () => {
    // 40 KB of arguments: past the 16 KB first read, where the kernel hands
    // back other bytes of the area, not a prefix.
    const long = ["a".repeat(20_000), "b".repeat(20_000), "tail"];
    const child = Bun.spawn(["/bin/sh", "-c", "sleep 30; true", "sh", ...long]);
    try {
      let argv: string[] | null = null;
      // Bounded wait for the test's own child to be exec'd.
      for (let i = 0; i < 200 && argv?.[0] !== "/bin/sh"; i++) {
        argv = processArgv(child.pid);
        await Bun.sleep(10);
      }
      expect(argv).toEqual(["/bin/sh", "-c", "sleep 30; true", "sh", ...long]);
    } finally {
      child.kill();
      await child.exited;
    }
  });

  test("readProcessGroup lists a group's members with their command lines, a zombie as such", async () => {
    // The leader forks a child that exits at once and is never reaped (a
    // zombie), then becomes a sleep.
    const leader = Bun.spawn(
      ["/bin/sh", "-c", "/bin/sh -c 'exit 0' & exec /bin/sleep 30"],
      {
        detached: true,
      },
    );
    try {
      let members: GroupProcess[] = [];
      // Bounded wait for the test's own fixture (the exec and the child's exit).
      for (let i = 0; i < 200; i++) {
        const group = readProcessGroup(leader.pid);
        if (group.kind !== "read") throw new Error(group.reason);
        members = group.members;
        if (
          members.some((m) => m.zombie) &&
          members.some((m) => m.command === "/bin/sleep 30")
        )
          break;
        await Bun.sleep(25);
      }
      expect(members).toHaveLength(2);
      const live = members.find((m) => !m.zombie);
      expect(live).toMatchObject({
        pid: leader.pid,
        ppid: process.pid,
        name: "sleep",
        command: "/bin/sleep 30",
      });
      const zombie = members.find((m) => m.zombie);
      expect(zombie).toMatchObject({ ppid: leader.pid });
      expect(zombie!.command).toBe(`(${zombie!.name})`);
    } finally {
      process.kill(-leader.pid, "SIGKILL");
      await leader.exited;
    }
    const after = readProcessGroup(leader.pid);
    if (after.kind !== "read") throw new Error(after.reason);
    expect(after.members.filter((m) => !m.zombie)).toEqual([]);
  });

  // Asserts a real demotion, which needs a process the kernel lets change a
  // tier: not one inside Claude Code's Bash sandbox, whose profile denies
  // setpriority (there the answer is `failed`, EPERM, which is the truth).
  test.skipIf(!canWriteOwnDarwinTier())(
    "demoteToBackground puts a child in darwinbg, read back",
    async () => {
      const child = Bun.spawn(["/bin/sleep", "30"]);
      try {
        const out = demoteToBackground(child.pid);
        // A test run from an agent session is darwinbg already, and so is its child.
        expect(["demoted", "already-background"]).toContain(out.kind);
        expect(schedulingPriority(child.pid)).toBeLessThanOrEqual(
          BACKGROUND_PRIORITY,
        );
      } finally {
        child.kill();
        await child.exited;
      }
    },
  );

  test("a pid that names nothing is gone", () => {
    expect(demoteToBackground(999_999).kind).toBe("gone");
    expect(processPath(999_999)).toBeNull();
    expect(processArgv0(999_999)).toBeNull();
    expect(processArgv(999_999)).toBeNull();
    expect(readProcessGroup(999_999)).toEqual({ kind: "read", members: [] });
    expect(schedulingPriority(999_999)).toBeNull();
  });
});

describe.if(process.platform !== "darwin")("proc-table (elsewhere)", () => {
  test("says it cannot read", () => {
    expect(readProcessTable().kind).toBe("unsupported");
    expect(listProcesses().kind).toBe("unsupported");
    expect(demoteToBackground(process.pid).kind).toBe("unsupported");
    expect(readProcessGroup(process.pid).kind).toBe("unsupported");
    expect(processArgv(process.pid)).toBeNull();
  });
});
