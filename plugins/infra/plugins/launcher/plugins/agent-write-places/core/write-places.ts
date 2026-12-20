// Where one app-launched agent may write — the whole list, declared once.
//
// The launch computes it (`agentWritePlaces`) and delivers it into the agent's
// own environment (`EQUIN_WRITE_PLACES`). Everything that enforces or explains
// the boundary reads that one value: the Write/Edit guard (`guards`
// `main-edits`) and its refusal message today, the Bash sandbox's write list
// next (research/2026-12-19-global-agent-output-location.md, Part 2) — so they
// cannot disagree.
//
// Each place says what it is for. `files` is where the agent puts its own
// files: its workspace, scratch, the output folder. `tools` is state its
// commands keep (the data root, the repository's git dir, caches, the CLI's
// own settings): the sandbox must let a build or a commit write there, but a
// hand edit of `~/.claude/settings.json` or of main's config is not something
// the list is meant to open — so the Write/Edit guard reads the `files` places
// only, from the same value.
//
// Plain data, no imports: the guard hook reads this before anything is
// installed.

/** What one launch knows about where its agent works. */
export interface AgentLaunchPlaces {
  /** The workspace the agent runs in (a worktree, a project folder, a scratch dir). */
  workspaceRoot: string;
  /** Its session's scratch directory (`agentScratchDir`). */
  scratchDir: string;
  /** The data root (`~/.equin`, or wherever this install keeps it). */
  dataRoot: string;
  /** The agent output folder (`agentOutputDir`). */
  outputDir: string;
  /**
   * The git dir of the repository the workspace is a linked worktree of — its
   * commits and rebases write there — or `null` when the workspace is no
   * linked worktree (its own `.git` directory is inside it, or it has none).
   */
  repoGitDir: string | null;
  /** The account's home directory. */
  home: string;
}

/**
 * Tool caches and state under the home directory: what a build, an install or
 * the agent's own CLI writes there. Relative to the home.
 */
export const HOME_TOOL_PLACES: readonly string[] = [
  ".cache",
  ".bun",
  ".npm",
  ".cargo",
  ".rustup",
  ".local",
  "go",
  "Library/Caches",
  ".claude",
  ".claude.json",
];

/** One place on the list: a directory (it and everything below it) or a single file, absolute, as spelled. */
export interface WritePlace {
  path: string;
  /** `files`: the agent's own files, by any tool. `tools`: state its commands keep — not for a hand edit. */
  use: "files" | "tools";
}

/**
 * Every place the agent of `launch` may write — a reader compares by real
 * path. Not on it: the rest of the home directory
 * (`~/Downloads`, `~/Documents`, `~/Movies`, `~/Desktop`, a new folder in
 * `~`), the main checkout's working tree and other worktrees.
 */
export function agentWritePlaces(launch: AgentLaunchPlaces): WritePlace[] {
  const files = (path: string): WritePlace => ({ path, use: "files" });
  const tools = (path: string): WritePlace => ({ path, use: "tools" });
  const places = [
    files(launch.workspaceRoot),
    files(launch.scratchDir),
    files("/tmp"),
    files(launch.outputDir),
    tools(launch.dataRoot),
    ...(launch.repoGitDir === null ? [] : [tools(launch.repoGitDir)]),
    ...HOME_TOOL_PLACES.map((rel) => tools(`${launch.home}/${rel}`)),
  ];
  // A path named twice keeps its first use (`files` before `tools`).
  const seen = new Set<string>();
  return places.filter((p) => {
    if (seen.has(p.path)) return false;
    seen.add(p.path);
    return true;
  });
}

function isWritePlace(value: unknown): value is WritePlace {
  if (typeof value !== "object" || value === null) return false;
  const { path, use } = value as { path?: unknown; use?: unknown };
  return (
    typeof path === "string" &&
    path.startsWith("/") &&
    (use === "files" || use === "tools")
  );
}

/** The list as one environment value. */
export function encodeWritePlaces(places: readonly WritePlace[]): string {
  return JSON.stringify(places);
}

/**
 * The list a launch delivered, from its environment value. Throws on a value
 * that is not one: a list read as empty would refuse every write, and one read
 * as absent would fall back to a human session's looser rule.
 */
export function decodeWritePlaces(value: string): WritePlace[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch (err) {
    throw new Error(`write places: not JSON (${value.slice(0, 80)})`, {
      cause: err,
    });
  }
  if (
    !Array.isArray(parsed) ||
    parsed.length === 0 ||
    !parsed.every(isWritePlace)
  )
    throw new Error(
      `write places: expected a non-empty list of { path (absolute), use } (${value.slice(0, 80)})`,
    );
  return parsed;
}
