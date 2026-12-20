import { fstatSync, openSync, readSync } from "node:fs";
import { adoptFd, type OwnedFd } from "@plugins/packages/plugins/owned-fd/core";
import { existsSync } from "@plugins/packages/plugins/timed-fs/core";
import { REPO_ROOT } from "@plugins/infra/plugins/paths/plugins/repo-root/core";
import { agentScratchDir } from "@plugins/infra/plugins/launcher/plugins/agent-scratch/core";
import {
  machineDeclaredRootEntriesSync,
  mainCheckoutsSync,
} from "@plugins/infra/plugins/paths/core";
import { dataRootLayout } from "@plugins/infra/plugins/paths/plugins/data-root-layout/core";
import type { DataRootView } from "@plugins/infra/plugins/paths/core";
import { isWithin, realTargetSync } from "./real-path";
import { worktreeContextOf } from "./worktree-root";
import type {
  AllowVerdict,
  DenyVerdict,
  GuardContext,
  InformVerdict,
  Landing,
  RewriteVerdict,
  TranscriptRead,
} from "./types";

/**
 * How much of the transcript's tail to read.
 *
 * Transcripts reach tens of MB in a long session and this runs inside a hook,
 * so the read is bounded rather than whole-file. The tail is the right end: a
 * guard asks about something that happened during its own window — at most the
 * last 30 minutes — which no session fills with 64 MB of output.
 */
const TRANSCRIPT_TAIL_BYTES = 64 * 1024 * 1024;

function readTail(path: string): TranscriptRead {
  let fd: OwnedFd;
  try {
    fd = adoptFd(openSync(path, "r"));
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code == null) throw err;
    return { kind: "unavailable", why: `transcript unreadable (${code})` };
  }
  try {
    const size = fstatSync(fd.fd).size;
    const length = Math.min(size, TRANSCRIPT_TAIL_BYTES);
    const buf = Buffer.allocUnsafe(length);
    readSync(fd.fd, buf, 0, length, size - length);
    return { kind: "read", text: buf.toString("utf8") };
  } finally {
    fd.close();
  }
}

/**
 * Every checkout that is main: the repo's own checkout (what main is built
 * from, where `./equin push` lands) and every main slot
 * (`infra/git/main-slots`: what main serves right now), as git's worktree
 * registry and the slot stamp say (`mainCheckoutsSync`) — read from the
 * checkout these guards run from (an agent's own worktree, or the main slot a
 * scratch agent's hooks run from), which is a checkout of the same
 * repository. Both are main: protecting only one left the other open to a
 * Bash write (task-1797360649). `markedRepo` — the repo the agent's worktree
 * path names — is main too, whatever the registry says (a test's fake root).
 * A checkout with no git files (a compiled release) is main by itself.
 */
function mainRoots(markedRepo: string | undefined): readonly string[] {
  const derived: readonly string[] = mainCheckoutsSync(REPO_ROOT);
  const roots =
    derived.length > 0
      ? derived
      : [worktreeContextOf(REPO_ROOT)?.repoRoot ?? REPO_ROOT];
  return markedRepo === undefined || roots.includes(markedRepo)
    ? roots
    : [markedRepo, ...roots];
}

/**
 * A Claude session id as one path segment. A payload with an odd one still
 * gets a context — every guard runs on it — and a scratch dir that is merely
 * not unique, rather than a throw.
 */
const SESSION_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

let declaredRootEntries: ReadonlySet<string> | undefined;
let dataRootView: DataRootView | undefined;

/**
 * The data root as `data-root-writes` reads it: every spelling of the root
 * (the root, and the legacy name while it links to it), a disk probe, and the
 * machine's grandfathered root entries — read once per hook process, and only
 * when a write names a top-level entry that is neither a kind nor a shim.
 * Built on first read: a split install throws `DataRootSplitError` there, on
 * the one guard that reads a path, not on every hook call.
 */
function dataRootViewSync(): DataRootView {
  if (dataRootView) return dataRootView;
  const layout = dataRootLayout();
  dataRootView = {
    roots:
      layout.kind === "current" && layout.legacyLink
        ? [layout.root, layout.legacy]
        : [layout.root],
    existsSync,
    declaredRootEntriesSync: () =>
      (declaredRootEntries ??= machineDeclaredRootEntriesSync()),
  };
  return dataRootView;
}

export function createContext(
  cwd: string,
  sessionId = "unknown",
  writableDataDirs: readonly string[] = [],
  /**
   * `transcript_path` off the PreToolUse payload. Optional because a caller
   * that isn't the hook (a test, the transcript replay) has no session file —
   * absence surfaces as the `unavailable` arm, never as an empty transcript.
   */
  transcriptPath?: string,
  /**
   * The subagent this call came from, from the payload's `agent_id` /
   * `agent_type`. `null` means the main conversation — see `GuardContext.agent`.
   * Last and defaulted so the many `createContext(cwd)` calls in tests stay as
   * they are; a test that cares passes it.
   */
  agent: { id: string; type: string } | null = null,
  /** `tool_use_id` off the payload — see `GuardContext.toolUseId`. */
  toolUseId: string | null = null,
  /** The launch-named workspace root — see `GuardContext.workRoot`. */
  workspaceRoot: string | null = null,
  /** The launch-delivered `EQUIN_SCRATCH` — see `GuardContext.scratch`. */
  scratchDir: string | null = null,
  /** The launch-delivered write list and output folder — see `GuardContext.launchPlaces`. */
  launchPlaces: {
    outputDir: string;
    writePlaces: readonly { path: string; use: "files" | "tools" }[];
  } | null = null,
): GuardContext {
  const workRoot = workspaceRoot ?? worktreeContextOf(cwd)?.worktreeRoot ?? cwd;
  // Main is guarded for an agent in a worktree and for an app-launched agent
  // in any other workspace (scratch); a human session in the main checkout
  // itself guards none.
  const markedRepo = worktreeContextOf(workRoot)?.repoRoot;
  const guardsMain = markedRepo !== undefined || workspaceRoot !== null;
  let protectedRoots: readonly string[] | undefined;
  const roots = (): readonly string[] =>
    (protectedRoots ??= guardsMain ? mainRoots(markedRepo) : []);
  // Real forms, resolved once per hook process and only when a guard asks
  // where a path lands (`mainRootOf`).
  let realWorkRoot: string | undefined;
  let realPlaces: readonly string[] | undefined;
  let realRoots: readonly { root: string; real: string }[] | undefined;
  return {
    cwd,
    workRoot,
    // Read lazily: listing the repo's worktree registry is a stat per linked
    // worktree (a few ms with ~250 of them), paid only on calls whose guards
    // ask — main-writes on every Bash call, the file guards when they refuse.
    get protectedRoots(): readonly string[] {
      return roots();
    },
    // A path that really lands in the workspace is answered before main's
    // roots are listed (a few ms), so a write in the workspace — nearly every
    // one — costs a realpath or two.
    landingOf(path: string): Landing {
      const real = realTargetSync(path);
      realWorkRoot ??= realTargetSync(workRoot);
      if (isWithin(real, realWorkRoot)) return { kind: "workspace", real };
      realRoots ??= roots().map((root) => ({
        root,
        real: realTargetSync(root),
      }));
      const hit = realRoots.find((r) => isWithin(real, r.real));
      return hit === undefined
        ? { kind: "elsewhere", real }
        : {
            kind: "main",
            real,
            root: hit.root,
            rest: real.slice(hit.real.length),
          };
    },
    sessionId,
    writableDataDirs,
    agent,
    toolUseId,
    scratch:
      scratchDir === null
        ? {
            dir: agentScratchDir(
              SESSION_SEGMENT.test(sessionId) ? sessionId : "unknown",
            ),
            delivered: false,
          }
        : { dir: scratchDir, delivered: true },
    launchPlaces:
      launchPlaces === null
        ? null
        : {
            ...launchPlaces,
            // Real forms resolved once per hook process, on the first path
            // that lands outside the workspace and main.
            holdsFile(real: string): boolean {
              realPlaces ??= launchPlaces.writePlaces
                .filter((p) => p.use === "files")
                .map((p) => realTargetSync(p.path));
              return realPlaces.some((place) => isWithin(real, place));
            },
          },
    get dataRoot(): DataRootView {
      return dataRootViewSync();
    },
    readTranscript(): TranscriptRead {
      if (!transcriptPath)
        return {
          kind: "unavailable",
          why: "no transcript path in the payload",
        };
      return readTail(transcriptPath);
    },
    allow(): AllowVerdict {
      return { kind: "allow" };
    },
    deny(reason: string): DenyVerdict {
      return { kind: "deny", reason };
    },
    fatal(reason: string): DenyVerdict {
      return { kind: "deny", reason, fatal: true };
    },
    warn(reason: string): DenyVerdict {
      return { kind: "deny", reason, allowOnRepeat: true };
    },
    inform(context: string): InformVerdict {
      return { kind: "inform", context };
    },
    rewrite(
      patch: Readonly<Record<string, unknown>>,
      note: string | null,
    ): RewriteVerdict {
      return { kind: "rewrite", patch, note };
    },
  };
}
