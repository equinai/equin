import { rm } from "node:fs/promises";
import { join } from "node:path";
import {
  readdir,
  readFile,
  stat,
} from "@plugins/packages/plugins/timed-fs/core";
import { wallNow } from "@plugins/packages/plugins/deadline/core";
import { isProcessAlive } from "@plugins/packages/plugins/process-alive/core";

/** How long a failed lease's log stays for whoever looks. */
const KEEP_MS = 24 * 60 * 60_000;

const LEASE_FILE_RE = /^(ob-[a-z0-9]+-[a-f0-9]+)\.(pid|log)$/;

function absentAsNull(err: unknown): null {
  if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
  throw err;
}

/**
 * Remove the pid files and logs of leases that ended without removing them
 * themselves (killed, or failed), a day after they were last written. Run at
 * each launch. A lease whose pid is alive is left alone however old: its 2 h
 * bound counts awake time, and its pid file is what its backend follows (a pid
 * reused by another process only delays the removal until that one ends). One
 * still starting has no pid yet, and is younger than a day.
 */
export async function sweepEndedLeases(
  dir: string,
  now: number = wallNow("retention"),
): Promise<void> {
  const alive = new Map<string, Promise<boolean>>();
  const isAlive = (lease: string): Promise<boolean> => {
    let answer = alive.get(lease);
    if (answer === undefined) {
      answer = leaseAlive(join(dir, `${lease}.pid`));
      alive.set(lease, answer);
    }
    return answer;
  };
  await Promise.all(
    (await readdir(dir)).map(async (name) => {
      const lease = LEASE_FILE_RE.exec(name)?.[1];
      if (lease === undefined) return;
      const path = join(dir, name);
      const info = await stat(path).catch(absentAsNull);
      if (info === null || now - info.mtimeMs < KEEP_MS) return;
      if (await isAlive(lease)) return;
      await rm(path, { force: true });
    }),
  );
}

async function leaseAlive(pidFile: string): Promise<boolean> {
  const text = await readFile(pidFile, "utf8").catch(absentAsNull);
  const pid = Number(text?.trim());
  // Absent, or cut short by a kill mid-write: no process to ask about.
  return Number.isInteger(pid) && pid > 0 && isProcessAlive(pid);
}
