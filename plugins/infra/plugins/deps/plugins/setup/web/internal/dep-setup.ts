import { useLive } from "@plugins/network/plugins/live/web";
import { foldResource } from "@plugins/network/plugins/live/plugins/live-state/web";
import { useEndpointMutation } from "@plugins/infra/plugins/endpoints/web";
import {
  depsStates,
  installDepEndpoint,
  type DepRow,
} from "@plugins/infra/plugins/deps/core";

/** Whether a set of dependencies a feature needs is installed on this machine. */
export type DepSetup =
  | { kind: "loading" }
  /** Nothing to set up: every dependency is installed. */
  | { kind: "ready" }
  /**
   * Something to download: `install()` fetches `sizeHint` (what is missing,
   * not the whole set). `update`: the user set it up before (a dependency
   * is kept) and an upgrade moved one, so this is an update, not an opt-in —
   * main installs it on its own after its next restart.
   */
  | { kind: "absent"; sizeHint: string; update: boolean }
  | { kind: "installing"; line: string | null }
  | { kind: "failed"; message: string }
  /** This page cannot reach the machine's dependencies (no machine). */
  | { kind: "unavailable" };

/** The dependencies a setup is about. */
export interface DepSetupSet {
  deps: readonly string[];
  /**
   * What the whole set downloads, said when every dependency is absent.
   * Unset: the absent rows' own hints, joined with " + ".
   */
  sizeHint?: string;
}

/**
 * Folds the `deps.states` rows of `set.deps` into one setup state: a failed
 * dependency wins, then an installing one (its last log line), then the
 * absent ones (their size; `update` when any of the set is kept), else ready.
 * A dependency with no row is a programming error and throws.
 */
export function foldDepSetup(
  rows: readonly DepRow[],
  set: DepSetupSet,
): DepSetup {
  const deps = set.deps.map((id) => {
    const row = rows.find((r) => r.id === id);
    if (!row)
      throw new Error(`[deps/setup] dependency "${id}" is not declared`);
    return row;
  });
  const states = deps.map((row) => row.state);
  const failed = states.find((s) => s.kind === "failed");
  if (failed?.kind === "failed")
    return { kind: "failed", message: failed.message };
  const installing = states.find((s) => s.kind === "installing");
  if (installing?.kind === "installing") {
    return { kind: "installing", line: installing.logTail.at(-1) ?? null };
  }
  const missing = deps.filter((row) => row.state.kind === "absent");
  if (missing.length > 0) {
    return {
      kind: "absent",
      sizeHint:
        missing.length === deps.length && set.sizeHint !== undefined
          ? set.sizeHint
          : missing.map((row) => row.sizeHint).join(" + "),
      update: deps.some((row) => row.kept),
    };
  }
  return { kind: "ready" };
}

/**
 * Whether the dependencies `depIds` are installed, pushed live
 * (`deps.states`), and `install()` — the user's opt-in — asking for every
 * one, which marks them kept (infra/deps keeps them installed across
 * upgrades). The install runs in infra/deps' job; this only reads its
 * progress. `options.sizeHint`: what the whole set downloads (see
 * `DepSetupSet`).
 */
export function useDepSetup(
  depIds: readonly string[],
  options: { sizeHint?: string } = {},
): {
  setup: DepSetup;
  install: () => void;
} {
  const deps = [...new Set(depIds)];
  const result = useLive(depsStates);
  const mutation = useEndpointMutation(installDepEndpoint);
  const setup = foldResource(result, {
    loading: (): DepSetup => ({ kind: "loading" }),
    unavailable: (): DepSetup => ({ kind: "unavailable" }),
    error: (err): DepSetup => ({
      kind: "failed",
      message: err instanceof Error ? err.message : String(err),
    }),
    ready: (rows): DepSetup =>
      foldDepSetup(rows, { deps, sizeHint: options.sizeHint }),
  });
  const rows = foldResource(result, {
    loading: () => null,
    unavailable: () => null,
    error: () => null,
    ready: (r) => r,
  });
  function install(): void {
    if (mutation.kind === "unavailable" || rows === null) return;
    // Every dependency, the installed ones too: the install endpoint marks
    // each one kept, so a later move of any of them is installed for the
    // user instead of asking them to set up again. One already installed at
    // its identity is a no-op install.
    for (const id of deps) {
      const row = rows.find((r) => r.id === id);
      if (row?.state.kind !== "installing") mutation.mutate({ body: { id } });
    }
  }
  return { setup, install };
}
