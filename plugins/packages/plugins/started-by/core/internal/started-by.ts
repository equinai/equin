import {
  envEntries,
  readEnv,
  setEnv,
} from "@plugins/infra/plugins/launcher/plugins/env-names/core";

/** On whose account a process runs. `equin`: nobody asked, it runs by itself. */
export const STARTERS = ["agent", "user", "equin"] as const;
export type Starter = (typeof STARTERS)[number];

export interface StartedBy {
  /** `null`: not known (a command someone typed in a terminal of their own). */
  by: Starter | null;
  /** The job run or operation this process is part of; `null` when none. */
  parent: string | null;
}

const MAX_PARENT = 200;

/** The env entry telling a process about to be spawned who started it. */
export function startedByEnv(startedBy: StartedBy): Record<string, string> {
  return envEntries({ OP_STARTED_BY: JSON.stringify(startedBy) });
}

/** The same, for every process this one spawns from now on. */
export function setStartedBy(startedBy: StartedBy): void {
  setEnv("OP_STARTED_BY", JSON.stringify(startedBy));
}

/**
 * Who started this process. Never throws and never guesses: no entry, or one
 * this code cannot read (another version's), says nothing is known.
 */
export function readStartedBy(): StartedBy {
  const unknown: StartedBy = { by: null, parent: null };
  const raw = readEnv("OP_STARTED_BY");
  if (raw === undefined) return unknown;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (err) {
    if (err instanceof SyntaxError) return unknown;
    throw err;
  }
  if (typeof value !== "object" || value === null) return unknown;
  const { by, parent } = value as Record<string, unknown>;
  return {
    by: STARTERS.find((s) => s === by) ?? null,
    parent:
      typeof parent === "string" && parent !== "" && parent.length <= MAX_PARENT
        ? parent
        : null,
  };
}
