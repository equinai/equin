import { SAMPLE } from "@plugins/infra/plugins/paths/server";
import { spawnCaptured } from "@plugins/infra/plugins/spawn/core";

/**
 * Sample the stack of a test process that must be ended, then kill it. The
 * kill is unconditional: a sampler that fails (its exit is printed) or throws
 * (rethrown) never leaves the process running. `sample` is macOS's; elsewhere
 * the process is only killed.
 *
 * Resolves to the sample's path, or null where none was taken.
 */
export async function sampleAndKill(o: {
  pid: number;
  samplePath: string;
  kill: () => void;
}): Promise<string | null> {
  try {
    if (process.platform !== "darwin") return null;
    const sampled = await spawnCaptured(
      [SAMPLE, String(o.pid), "3", "-file", o.samplePath],
      { timeoutMs: 60_000 },
    );
    if (sampled.exitCode === 0) return o.samplePath;
    console.error(
      `(sample exited ${sampled.exitCode}${sampled.signalCode ? ` (${sampled.signalCode})` : ""}: ${sampled.stderr.trim()})`,
    );
    return null;
  } finally {
    o.kill();
  }
}
