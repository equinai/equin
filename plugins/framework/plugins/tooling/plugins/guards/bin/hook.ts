// First: the data root, which the imports below may read.
import "./declare-data-root";
import { prototypesDir } from "@plugins/apps/plugins/prototypes/data-dirs";
import {
  envName,
  readEnv,
} from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import { decodeWritePlaces } from "@plugins/infra/plugins/launcher/plugins/agent-write-places/core";
import { runHook } from "../core/runner";
import { REPO_ROOT } from "@plugins/infra/plugins/paths/plugins/repo-root/core";

/**
 * The PreToolUse hook proper: the payload Claude Code piped in → what to print
 * on stdout ("" lets the call through silently). Loaded and run by the
 * bootstrap (`./guard.ts`), which falls back to main's guard when THIS module
 * — or anything it imports — cannot load or throws.
 */
export async function guardHook(raw: string): Promise<string> {
  let input: unknown = {};
  if (raw.trim()) {
    try {
      input = JSON.parse(raw);
    } catch (err) {
      if (!(err instanceof SyntaxError)) throw err;
      // malformed input — allow (don't block tool use on parse failure)
      return "";
    }
  }
  // Delivered together by an app launch; an agent launched before the list
  // existed has neither and keeps the guards' own short list.
  const writePlaces = readEnv("WRITE_PLACES");
  const outputDir = readEnv("OUTPUT");
  // One without the other is a broken launch, not a human session: reading it
  // as "no list" would quietly apply the looser rule.
  if (Boolean(writePlaces) !== Boolean(outputDir))
    throw new Error(
      `guards: ${envName("WRITE_PLACES")} and ${envName("OUTPUT")} are delivered together, and only one is set`,
    );
  const output = await runHook(input as Parameters<typeof runHook>[0], {
    /**
     * The directories outside the checkout an agent may write into, read from
     * their owners' declarations at hook time.
     *
     * `bin/` is where this can happen at all: a `data-dirs` module is
     * importable from `server`/`shared`/`bin`, never from `core/`, so the
     * guards themselves cannot name a data dir (see
     * `GuardContext.writableDataDirs`). Reading `.path` here — a getter,
     * resolved per read — is what keeps the guard aligned with the declaration
     * when the directory moves.
     *
     * Prototypes qualify precisely because they are NOT in git:
     * `prototypes/CLAUDE.md` tells every agent to write its mock into this
     * tree, and the declaration's `reclaim: never` says the folder on disk is
     * the only copy of that work.
     */
    writableDataDirs: [prototypesDir.path],
    // Set by an app launch for every workspace kind; absent in a human session.
    workspaceRoot: readEnv("WORKSPACE_ROOT") || null,
    scratchDir: readEnv("SCRATCH") || null,
    launchPlaces:
      writePlaces && outputDir
        ? { outputDir, writePlaces: decodeWritePlaces(writePlaces) }
        : null,
    // Loaded on a crash only: the outbox writer and spawn stay off every call.
    crashSink: async () =>
      (await import("./crash-sink")).outboxCrashSink(REPO_ROOT),
    // Loaded when a bypass is used only, for the same reason.
    bypassSink: async () => (await import("./bypass-sink")).outboxBypassSink(),
  });
  return output === null ? "" : JSON.stringify(output);
}
