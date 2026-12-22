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
// files: its workspace, scratch, the temp folders, the output folder. `tools`
// is state its commands keep (the data root, the repository's git dir,
// caches, the folders a registered repository's tools write): the sandbox must
// let a build or a commit write there, but a hand edit of main's config is not
// something the list is meant to open — so the Write/Edit guard reads the
// `files` places only, from the same value.
//
// Claude Code's own folder (`~/.claude`, `~/.claude.json`) is on NEITHER list:
// the CLI writes its state itself, outside the sandbox, and no command an
// agent runs needs to (see `HOME_TOOL_PLACES`). Its user settings there are a
// settings source of every session on the machine, read live: a `sandbox`
// block in them adds to every agent's write list, so a place that held them
// would let an agent widen its own.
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
  /**
   * The account's own temp folder when it is not `/tmp` (macOS:
   * `/var/folders/…/T`, where `mktemp` and system frameworks put temp files
   * whatever `TMPDIR` says), or `null`.
   */
  userTempDir: string | null;
  /**
   * Folders outside the standard list that the workspace's own tools keep
   * state in, as the USER declared them (a registered repository's
   * `writePlaces`: Godot's data folder) — absolute. Never something the
   * agent or its workspace's files can name.
   */
  workspaceToolPlaces: readonly string[];
  /**
   * Folders outside the standard list the user let this agent write, when it
   * (or, for an always-allowed one, an earlier agent) asked: absolute
   * (`launcher/granted-folders`).
   */
  grantedFolders: readonly string[];
}

/**
 * Where the record of the granted folders is kept: on no write list, and
 * refused by the sandbox (`denyWrite`) and the Write/Edit guard even inside a
 * folder the user granted, so no agent can write its own grants. Not under
 * the data root, which every agent's commands may write.
 */
export function folderGrantsDir(home: string, platform: string): string {
  return platform === "darwin"
    ? `${home}/Library/Application Support/equin/folder-grants`
    : `${home}/.config/equin/folder-grants`;
}

/**
 * Tool caches and state under the home directory: what a build or an install
 * writes there. Relative to the home.
 *
 * Not `.claude` nor `.claude.json` (on the list until 2026-12-20). Measured
 * with Claude Code 2.1.345 (task-1797786288-aqkydx): with neither on the
 * list, a sandboxed session's Bash works unchanged — the CLI keeps its own
 * state from outside the sandbox (transcripts, a large output's file, the
 * shell snapshot), and a command's working files (its background output, its
 * cwd record) are under `/tmp/claude-<uid>`. With them on the list a command
 * could write whatever Claude Code's own built-in write protection of that
 * folder does not name — and the user settings file there, were that
 * protection ever to miss a spelling, widens every agent's sandbox.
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
];

/** One place on the list: a directory (it and everything below it) or a single file, absolute, as spelled. */
export interface WritePlace {
  path: string;
  /** `files`: the agent's own files, by any tool. `tools`: state its commands keep — not for a hand edit. */
  use: "files" | "tools";
}

/**
 * Every place the agent of `launch` may write — a reader compares by real
 * path. Not on it, unless the user granted it: the rest of the home directory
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
    ...(launch.userTempDir === null ? [] : [files(launch.userTempDir)]),
    files(launch.outputDir),
    ...launch.grantedFolders.map(files),
    tools(launch.dataRoot),
    ...(launch.repoGitDir === null ? [] : [tools(launch.repoGitDir)]),
    ...HOME_TOOL_PLACES.map((rel) => tools(`${launch.home}/${rel}`)),
    ...launch.workspaceToolPlaces.map(tools),
  ];
  for (const p of places)
    if (!p.path.startsWith("/"))
      throw new Error(`write places: "${p.path}" is not an absolute path`);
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
