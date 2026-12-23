import { join } from "node:path";
import type { BuildSource } from "@plugins/infra/plugins/deps/plugins/build/deps";
import type { Ready } from "@plugins/infra/plugins/deps/deps";
import type { AppPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import {
  spawnPassthrough,
  spawnToFile,
  type LeftBehindProcess,
  type SpawnGroupResult,
} from "@plugins/infra/plugins/spawn/core";
import {
  listProcesses,
  signalProcessGroup,
} from "@plugins/packages/plugins/proc-table/core";
import {
  existsSync,
  readFileSync,
} from "@plugins/packages/plugins/timed-fs/core";

/** The running program, as the caller may watch and end it. */
export interface KeptChild {
  /** The program's pid; null in the moment before its keeper has started it. */
  programPid: () => number | null;
  /** End the program and everything it started, now. */
  end: () => void;
}

export interface KeptOptions {
  cwd: string;
  env: Record<string, string | undefined>;
  /** Appended to with the program's output; inherited when absent. */
  outputPath?: AppPath;
  /** A path of this run's own, not there yet: what the keeper says it did. */
  recordPath: string;
  onSpawn?: (child: KeptChild) => void;
}

/**
 * Run `argv` to completion; everything it started ends with it — when it
 * exits, when `end` is called, and when this process dies, SIGKILL included.
 * A descendant that left for a session of its own is reached too: the keeper
 * (`native/keeper.c`) asks the kernel whose it is. Resolves as the program
 * ended, with what it left running (`leftBehind`), now killed.
 *
 * `keeper: null` where there is none (Linux): the program then leads a process
 * group, which reaches neither a descendant that left it nor, once this
 * process is SIGKILLed, anything.
 */
export async function spawnKept(
  keeper: Ready<BuildSource> | null,
  argv: readonly [string, ...string[]],
  o: KeptOptions,
): Promise<SpawnGroupResult> {
  if (keeper === null) {
    const opts = {
      cwd: o.cwd,
      env: o.env,
      processGroup: "own" as const,
      onSpawn: (child: { pid: number; kill: (s: NodeJS.Signals) => void }) =>
        o.onSpawn?.({
          programPid: () => child.pid,
          end: () => child.kill("SIGKILL"),
        }),
    };
    return o.outputPath === undefined
      ? await spawnPassthrough([...argv], opts)
      : await spawnToFile([...argv], { ...opts, outputPath: o.outputPath });
  }

  // Not `processGroup: "own"`: that SIGKILLs the child's group when this
  // process exits, and a keeper that is SIGKILLed ends nothing. A plain child
  // gets SIGTERM, on which it ends the program first.
  const opts = {
    cwd: o.cwd,
    env: o.env,
    onSpawn: (child: { kill: (s: NodeJS.Signals) => void }) =>
      o.onSpawn?.({
        programPid: () => readRecord(o.recordPath).program?.pid ?? null,
        end: () => child.kill("SIGTERM"),
      }),
  };
  const kept = [
    join(keeper.dir, "keeper"),
    String(process.pid),
    o.recordPath,
    ...argv,
  ];
  const ended =
    o.outputPath === undefined
      ? await spawnPassthrough(kept, opts)
      : await spawnToFile(kept, { ...opts, outputPath: o.outputPath });
  const record = readRecord(o.recordPath);
  if (record.program === null && ended.signalCode === null)
    throw new Error(
      `[spawn/keeper] \`${argv[0]}\` was never started: its keeper exited ${ended.exitCode} (it says why on stderr)`,
    );
  if (record.refused.length > 0)
    console.error(
      `[spawn/keeper] the system refused to end ${record.refused.map((p) => `${p.pid} (${p.command})`).join(", ")}: still running.`,
    );
  else if (record.program !== null && !record.swept) {
    console.error(
      `[spawn/keeper] the keeper of \`${argv[0]}\` died (${ended.signalCode ?? ended.exitCode}) before it had ended everything: only the program's own process group is ended.`,
    );
    endAbandoned(record.program);
  }
  return { ...ended, leftBehind: record.left };
}

/** The group of a program whose keeper died, if it still is that program's. */
function endAbandoned(program: { pid: number; startUs: number }): void {
  const list = listProcesses();
  if (list.kind !== "read") return;
  const still = list.processes.some(
    (p) =>
      p.pid === program.pid &&
      p.pgid === program.pid &&
      p.startUs === program.startUs,
  );
  if (still) signalProcessGroup(program.pid, "SIGKILL");
}

interface KeeperRecord {
  program: { pid: number; startUs: number } | null;
  left: LeftBehindProcess[];
  refused: LeftBehindProcess[];
  swept: boolean;
}

/** The lines `native/keeper.c` writes (its header lists them). */
function readRecord(path: string): KeeperRecord {
  const record: KeeperRecord = {
    program: null,
    left: [],
    refused: [],
    swept: false,
  };
  if (!existsSync(path)) return record;
  // Whole lines only: the last may still be being written.
  for (const line of readFileSync(path, "utf8").split("\n").slice(0, -1)) {
    if (line === "swept") {
      record.swept = true;
      continue;
    }
    const m = /^(program|left|refused) (\d+) ?(.*)$/.exec(line);
    if (m === null)
      throw new Error(
        `[spawn/keeper] unreadable record line ${JSON.stringify(line)}`,
      );
    const pid = Number(m[2]);
    const text = m[3]!;
    if (m[1] === "program") record.program = { pid, startUs: Number(text) };
    else record[m[1] as "left" | "refused"].push({ pid, command: text });
  }
  return record;
}
