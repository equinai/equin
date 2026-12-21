import { readProcessGroup } from "@plugins/packages/plugins/proc-table/core";

/**
 * How many processes are in group `pgid` right now, zombies included (0 once
 * it is empty). macOS: the kernel's table, read in-process — `ps` cannot be
 * started inside Claude Code's Bash sandbox, where an agent's `./equin test`
 * may run. Elsewhere (`packages/proc-table` has no reader there): `ps -g`.
 */
export function processGroupSize(pgid: number): number {
  const group = readProcessGroup(pgid);
  if (group.kind === "read") return group.members.length;
  const ps = Bun.spawnSync(["ps", "-o", "pid=", "-g", String(pgid)]);
  const out = ps.stdout.toString().trim();
  // `ps` exits 1 when nothing matched: the group is empty.
  if (ps.exitCode !== 0 && !(ps.exitCode === 1 && out === ""))
    throw new Error(
      `ps -g ${pgid} exited ${ps.exitCode}: ${ps.stderr.toString().trim()}`,
    );
  return out.split(/\s+/).filter(Boolean).length;
}
