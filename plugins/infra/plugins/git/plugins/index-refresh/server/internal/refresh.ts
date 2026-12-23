import { randomBytes } from "node:crypto";
import { rm } from "node:fs/promises";
import type { SpawnTier } from "@plugins/packages/plugins/spawn-priority/core";
import {
  copyIndex,
  publishRefreshedIndex,
  type IndexPublish,
} from "@plugins/infra/plugins/git/plugins/private-index/core";
import { readFile, stat } from "@plugins/packages/plugins/timed-fs/core";
import {
  asAppPath,
  joinAppPath,
  appPathParent,
  type AppPath,
} from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import { GIT } from "@plugins/infra/plugins/paths/server";
import { spawnCaptured } from "@plugins/infra/plugins/spawn/core";
import { countRacyEntries } from "../../core";
import { untrackedCacheState, type UntrackedCacheState } from "./ignore-files";
import { wallNow } from "@plugins/packages/plugins/deadline/core";

/**
 * The tier a checkout's heavy children run at — never `inherit`: whoever waits
 * on the checkout decides it (a launch: `foreground`; prework and maintenance:
 * `background`).
 */
export type CheckoutTier = Exclude<SpawnTier, "inherit">;

// A status is a read: well past a fresh checkout's ~1 s walk, short of hiding a wedge.
const REFRESH_TIMEOUT_MS = 120_000;

// Asked for on the call, not left to the repo's config (a clone that never
// set it), as `computeTreeHash` does. And its mode: git makes the cache for the
// mode the config names, so under `status.showUntrackedFiles=all` it would be
// one our `normal` reads cannot use.
const WITH_UNTRACKED_CACHE = [
  "-c",
  "core.untrackedCache=true",
  "-c",
  "status.showUntrackedFiles=normal",
];

async function git(
  wtPath: string,
  // The subcommand, named apart from its options: the child's wait is
  // `git:<subcommand>`, so a slow one says which git it was.
  subcommand: "rev-parse" | "status",
  args: string[],
  opts: { indexFile?: string; signal?: AbortSignal; tier: CheckoutTier },
): Promise<string> {
  // Never an inherited GIT_INDEX_FILE: the index read here is the checkout's
  // own, or the private copy named.
  const { GIT_INDEX_FILE: _inherited, ...env } = process.env;
  const argv = [GIT, "-C", wtPath, ...args];
  const r = await spawnCaptured(argv, {
    wait: { layer: `git:${subcommand}` },
    tier: opts.tier,
    timeoutMs: REFRESH_TIMEOUT_MS,
    ...(opts.signal ? { signal: opts.signal } : {}),
    ...(opts.indexFile
      ? {
          env: { ...env, GIT_INDEX_FILE: opts.indexFile },
          privateIndexWrites: true,
        }
      : { env }),
  });
  if (r.timedOut || r.exitCode !== 0) {
    throw new Error(
      `${argv.join(" ")} ${r.timedOut ? `did not finish within ${REFRESH_TIMEOUT_MS} ms` : `failed (${r.ended})`}: ` +
        `${r.stderr.trim() || "<no stderr>"}`,
    );
  }
  return r.stdout.trim();
}

/** This checkout's own index, as git names it. */
async function indexPathOf(
  wtPath: string,
  tier: CheckoutTier,
  signal?: AbortSignal,
): Promise<AppPath> {
  return asAppPath(
    await git(
      wtPath,
      "rev-parse",
      ["rev-parse", "--path-format=absolute", "--git-path", "index"],
      { signal, tier },
    ),
  );
}

/**
 * Make a checkout's index vouch for its files again: refresh its stat data
 * (racily-clean entries re-checked by content once, then trusted) and fill its
 * untracked cache (`UNTR`, every directory's listing keyed by its mtime).
 *
 * Why: no git read of ours may write a checkout's index (spawn's child-env sets
 * `GIT_OPTIONAL_LOCKS=0` on every child), so whatever left the index unable to
 * vouch for the tree stays that way until the next real index write:
 *
 * - its untracked cache, created EMPTY (by its add, or the claim's switch), or
 *   REFUSED whole by git since an ignore file changed (`untrackedCacheState`) —
 *   every `git status` re-reads all ~11k directories: 0.6–2.5 s on a busy
 *   host, against 0.05–0.37 s filled (opendir 0);
 * - its racily-clean entries ({@link countRacyEntries}) — every `git status`
 *   and `git diff <rev>` re-reads and hashes each of those files (6,857 in one
 *   checkout: 0.6 s warm, 8 s cold, per read, for a branch with no change).
 *
 * How — `infra/git/private-index`, the protocol `computeTreeHash`'s publish
 * uses too: `git status` on a PRIVATE copy of the index (allowed to write
 * it: `privateIndexWrites`), then that copy replaces the real index by
 * compare-and-swap under git's own `index.lock`, taken `wx`, held for one stat
 * and one rename — only while nobody wrote the real index since it was copied,
 * and not at all while a git writer holds the lock. The copy differs from the
 * real index in stat data and the untracked cache only (status never stages).
 *
 * The untracked cache names the checkout's location: a spare's is dropped by
 * the claim's move, so refresh a checkout at its final path.
 */
export async function refreshCheckoutIndex(
  wtPath: string,
  // Who waits on it: `foreground` for a checkout a person is waiting on (an
  // agent's launch), `background` for prework and maintenance.
  tier: CheckoutTier,
  signal?: AbortSignal,
): Promise<IndexPublish> {
  return refreshIndexAt(
    wtPath,
    await indexPathOf(wtPath, tier, signal),
    tier,
    signal,
  );
}

/** {@link refreshCheckoutIndex} of the index already located at `realIndex`. */
async function refreshIndexAt(
  wtPath: string,
  realIndex: AppPath,
  tier: CheckoutTier,
  signal?: AbortSignal,
): Promise<IndexPublish>;
async function refreshIndexAt(
  wtPath: string,
  realIndex: AppPath,
  tier: CheckoutTier,
  signal: AbortSignal | undefined,
  // Whether the refreshed copy is worth publishing; false drops it.
  worthIt: (scratch: AppPath) => Promise<boolean>,
): Promise<IndexPublish | "no-better">;
async function refreshIndexAt(
  wtPath: string,
  realIndex: AppPath,
  tier: CheckoutTier,
  signal?: AbortSignal,
  worthIt?: (scratch: AppPath) => Promise<boolean>,
): Promise<IndexPublish | "no-better"> {
  const seen = await stat(realIndex, { bigint: true });
  const scratch = joinAppPath(
    appPathParent(realIndex),
    `${realIndex.slice(realIndex.lastIndexOf("/") + 1)}.refresh-${process.pid}-${randomBytes(4).toString("hex")}`,
  );
  try {
    // WITH the real index's mtime (racy git — see `copyIndex`).
    await copyIndex(realIndex, seen, scratch);
    await git(
      wtPath,
      "status",
      [
        ...WITH_UNTRACKED_CACHE,
        "status",
        "--porcelain",
        // The mode the cache is kept for — what its readers ask (the
        // edited-files pass, the tree hash). A cache made for another mode is
        // not used by them.
        "--untracked-files=normal",
      ],
      { indexFile: scratch, signal, tier },
    );
    if (worthIt && !(await worthIt(scratch))) return "no-better";
    return await publishRefreshedIndex(realIndex, scratch, seen);
  } finally {
    await rm(scratch, { force: true });
  }
}

/** What {@link refreshIndexIfUntrusted} found, and did. */
export type IndexTrust =
  /** Nothing git would re-read (or no index yet): nothing to do. */
  | { kind: "trusted"; entries: number }
  /** Why the index could not be trusted, and the refresh's publish outcome. */
  | {
      kind: "refreshed";
      entries: number;
      racy: number;
      untrackedCache: UntrackedCacheState;
      /** `no-better`: the refresh cured nothing, so the index was left alone. */
      publish: IndexPublish | "no-better";
    };

/**
 * Refresh `wtPath`'s index ({@link refreshCheckoutIndex}) when git could not
 * trust it — it holds racily-clean entries, or an untracked cache git would
 * not use (empty, or made under other ignore files than today's) — and only
 * then. The check reads the index and the ignore files, no git spawn while all
 * is well, so it can run on every index write a watch hears.
 *
 * The untracked cache is half of it because one edit of the user's global
 * ignore file makes git refuse the cache of EVERY checkout at once, for good:
 * on 2026-12-20 Claude Code added a line to `~/.config/git/ignore`, and three
 * days later 107 of 395 checkouts still re-read ~11k directories per `git
 * status` (0.7–2.1 s each, against 0.05–0.23 s refreshed).
 *
 * Published only when it cured something. Some doubt outlasts a refresh (a file
 * dated in the future is racy until that date; an ignore file may change while
 * git runs), and a published index is a write the watch hears and checks again:
 * publishing one no better than the last would refresh forever.
 *
 * A refresh written in the same whole second as the files it vouches for
 * would leave them racy again (git smudges them as it writes), so when the
 * index is that fresh this waits for the next second first — a one-shot
 * delay set by git's whole-second rule, not a poll.
 */
export async function refreshIndexIfUntrusted(
  wtPath: string,
  // The checkout's own index file (`<its git dir>/index`) and the repo's
  // common dir, as its caller located the checkout — a checkout watch knows
  // them, and watches them. Taken, not asked of git: this check runs on every
  // watch open and every index write heard, and nearly always finds nothing
  // wrong, so a `git rev-parse` here was a child per check for nothing. At the
  // background tier on a loaded host such a child took 26 s
  // (report-1796056091-oo8quu: 7 at once, the leases a restarted main reopens).
  indexFile: string,
  commonDir: string,
  signal?: AbortSignal,
): Promise<IndexTrust> {
  const realIndex = asAppPath(indexFile);
  let bytes: Uint8Array;
  let mtimeMs: number;
  try {
    const st = await stat(realIndex);
    mtimeMs = st.mtimeMs;
    bytes = await readFile(realIndex);
  } catch (err) {
    // A checkout whose index git has not written yet: nothing to trust.
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return { kind: "trusted", entries: 0 };
    }
    throw err;
  }
  const mtimeSec = Math.floor(mtimeMs / 1000);
  const { entries, racy } = countRacyEntries(bytes, mtimeSec);
  const untrackedCache = await untrackedCacheState(wtPath, commonDir, bytes);
  if (racy === 0 && !isUnusable(untrackedCache)) {
    return { kind: "trusted", entries };
  }
  const nextSecondMs = (mtimeSec + 1) * 1000 - wallNow("external");
  if (nextSecondMs > 0) await Bun.sleep(nextSecondMs + 5);
  return {
    kind: "refreshed",
    entries,
    racy,
    untrackedCache,
    // Heard on an index write a watch saw: maintenance, nobody waits on it.
    publish: await refreshIndexAt(
      wtPath,
      realIndex,
      "background",
      signal,
      async (scratch) => {
        const after = await readFile(scratch);
        const afterSec = Math.floor((await stat(scratch)).mtimeMs / 1000);
        if (countRacyEntries(after, afterSec).racy < racy) return true;
        return (
          isUnusable(untrackedCache) &&
          !isUnusable(await untrackedCacheState(wtPath, commonDir, after))
        );
      },
    ),
  };
}

function isUnusable(state: UntrackedCacheState): boolean {
  return state === "empty" || state === "refused";
}
