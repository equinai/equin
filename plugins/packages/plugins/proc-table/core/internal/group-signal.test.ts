import { describe, expect, test } from "bun:test";
import { GroupSignalRefusedError, signalProcessGroup } from "./group-signal";
import { readProcessGroup } from "./proc-table";

describe("signalProcessGroup", () => {
  test("a live group is signalled, an emptied one has exited", async () => {
    const child = Bun.spawn(["/bin/sleep", "30"], { detached: true });
    expect(signalProcessGroup(child.pid, 0)).toBe("signalled");
    expect(signalProcessGroup(child.pid, "SIGKILL")).toBe("signalled");
    await child.exited;
    expect(signalProcessGroup(child.pid, "SIGTERM")).toBe("exited");
  });

  test("ids that would reach other groups are refused", () => {
    // kill(-1) is every process of this account; kill(-0) our own group.
    for (const pgid of [1, 0, -5, 1.5, Number.NaN])
      expect(() => signalProcessGroup(pgid, 0)).toThrow("not a process group");
  });

  test.if(process.platform === "darwin")(
    "a group of only zombies has exited, though the kernel answers EPERM",
    async () => {
      // The parent puts its child in a group of its own and never reaps it.
      const parent = Bun.spawn(
        [
          "perl",
          "-MPOSIX",
          "-e",
          "$| = 1; my $c = fork(); if (!$c) { setpgid(0, 0); exit 0 } select(undef, undef, undef, 0.2); print $c; close STDOUT; sleep 30",
        ],
        { stdout: "pipe" },
      );
      try {
        const zombie = Number(await new Response(parent.stdout).text());
        expect(readProcessGroup(zombie)).toMatchObject({
          members: [{ pid: zombie, zombie: true }],
        });
        expect(() => process.kill(-zombie, "SIGTERM")).toThrow("EPERM");
        expect(signalProcessGroup(zombie, "SIGTERM")).toBe("exited");
      } finally {
        parent.kill("SIGKILL");
        await parent.exited;
      }
    },
  );

  test.if(process.platform === "darwin" && process.getuid?.() !== 0)(
    "a live group of another account is refused by name, never exited",
    () => {
      // Any root daemon that leads its own group; probed, never signalled.
      let pgid: number | undefined;
      for (let id = 2; id < 5_000 && pgid === undefined; id++) {
        const group = readProcessGroup(id);
        if (group.kind !== "read" || !group.members.some((m) => !m.zombie))
          continue;
        try {
          process.kill(-id, 0);
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code === "EPERM") pgid = id;
        }
      }
      if (pgid === undefined) throw new Error("no foreign group to probe");
      let thrown: unknown;
      try {
        signalProcessGroup(pgid, 0);
      } catch (err) {
        thrown = err;
      }
      expect(thrown).toBeInstanceOf(GroupSignalRefusedError);
      expect(
        (thrown as GroupSignalRefusedError).members?.length,
      ).toBeGreaterThan(0);
    },
  );
});
