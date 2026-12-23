import { envName } from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import type { WritePlace } from "@plugins/infra/plugins/launcher/plugins/agent-write-places/core";

// What a sandboxed Bash call's output says when the sandbox refused
// something. The CLI adds no note of its own: the agent sees only the tool's
// error ("mkdir: /Users/x/y: Operation not permitted", measured 2026-12-20),
// so the agent process reads the output here and adds where the file should
// go. A refusal whose output the command threw away (`2>/dev/null`) is not
// seen.

const PHRASE = /operation not permitted/i;

/**
 * The line shapes a SUCCESSFUL call's output is read for (`mkdir ~/x; echo
 * done` exits 0): a tool's own error line, Python's, Node's and the shell's. Narrower than
 * the phrase alone, since a successful call's output can quote anything (a
 * search for the phrase, this file).
 */
const SUCCESS_SHAPES: readonly RegExp[] = [
  /^[\w./()-]+: .*operation not permitted\b/i,
  /\[Errno 1\] Operation not permitted/,
  /\bEPERM: operation not permitted/,
  // zsh's own refusal, of a redirection (`echo x > ~/f`) or a command (`ps`).
  /^(?:\(eval\)|zsh):\d+: operation not permitted: /i,
];

/** One refused call. */
export interface SandboxRefusal {
  /** The absolute paths its refusal lines name (at most {@link MAX_PATHS}), none when a line names none (`ps`, a signal). */
  paths: string[];
  /** Its first refusal line, clipped. */
  line: string;
}

const MAX_PATHS = 5;
const MAX_LINE = 300;

function pathIn(line: string): string | null {
  const quoted = /['"](\/[^'"]+)['"]/.exec(line);
  if (quoted) return quoted[1]!;
  const bare = /(?:^|[\s:])(\/[^\s:'"]+)/.exec(line);
  return bare ? bare[1]! : null;
}

/** The lines of `output` worded as a refusal. `failed`: as in {@link sandboxRefusalOf}. */
export function refusalLines(output: string, failed: boolean): string[] {
  return output
    .split("\n")
    .filter(
      (l) =>
        PHRASE.test(l) && (failed || SUCCESS_SHAPES.some((s) => s.test(l))),
    );
}

/**
 * The refusal `output`, the text of one Bash result, words, or `null` when it
 * holds none. `failed`: the call itself failed (its output is its error). Words
 * only: a printed log holds the same lines, so `confirmedRefusal` decides.
 */
export function sandboxRefusalOf(
  output: string,
  failed: boolean,
): SandboxRefusal | null {
  const lines = refusalLines(output, failed);
  if (lines.length === 0) return null;
  const paths: string[] = [];
  for (const l of lines) {
    const path = pathIn(l);
    if (path !== null && !paths.includes(path) && paths.length < MAX_PATHS)
      paths.push(path);
  }
  return { paths, line: lines[0]!.trim().slice(0, MAX_LINE) };
}

function within(path: string, dir: string): boolean {
  return path === dir || path.startsWith(`${dir}/`);
}

/**
 * One spelling for a path and for a place of the list: macOS's `/tmp` and
 * `/var` are links into `/private`, the list holds the temp folder by its
 * real path and a command names it either way.
 */
function listSpelling(path: string): string {
  return within(path, "/private/tmp") || within(path, "/private/var")
    ? path.slice("/private".length)
    : path;
}

/** The paths of `refusal` that no place of `places` holds: the refused writes. */
export function refusedWrites(
  refusal: SandboxRefusal,
  places: readonly WritePlace[],
): string[] {
  return refusal.paths.filter((path) => {
    const spelled = listSpelling(path);
    return !places.some((p) => within(spelled, listSpelling(p.path)));
  });
}

const MAX_CALL = 160;

/**
 * Which call a note is about, in the note itself. Claude Code shows a hook's
 * note beside the results, not inside the one it was given for: in a parallel
 * batch of Bash calls the agent read a note as its neighbour's and a call's
 * as missing (2026-12-20, conv-1797810969-bn4m1c — every note was recorded
 * right after its own result). Naming the command and its refusal line makes
 * the note mean the same wherever it lands.
 */
function aboutCall(command: string, refusal: SandboxRefusal): string {
  const oneLine = command.replace(/\s+/g, " ").trim();
  const call =
    oneLine.length > MAX_CALL ? `${oneLine.slice(0, MAX_CALL)}…` : oneLine;
  return `Agent Bash sandbox, about the Bash call ${JSON.stringify(call)} (its output: ${JSON.stringify(refusal.line)}): `;
}

/**
 * What the agent is told after a refused call: which call it is about, where
 * the file should go, and how to ask the user for a folder outside the list
 * (the `folder.write` permission). With no refused write named (a path inside the list, or none), the
 * other things the sandbox refuses.
 */
export function sandboxRefusalHint(at: {
  refusal: SandboxRefusal;
  /** The refused call's command, as typed. */
  command: string;
  places: readonly WritePlace[];
  scratchDir: string;
  outputDir: string;
  /** The session's workspace lands by `./equin push`, run outside (a worktree). */
  pushOutside: boolean;
}): string {
  const writes = refusedWrites(at.refusal, at.places);
  const where =
    `Put a file only this session needs in $${envName("SCRATCH")} (${at.scratchDir}) and a file meant to last in $${envName("OUTPUT")}/<topic>/ (${at.outputDir}/<topic>/, made with mkdir -p; reuse the topic's folder if it exists). ` +
    'When the file must go in a folder outside the list, ask the user for that folder: call the tool request_permission({ permission: "folder.write", scope: { path: "<the folder, as narrow as the task allows>" }, reason: "<why, one line>" }), then end your turn; you are resumed with the answer. Nothing you can run widens the list (dangerouslyDisableSandbox is ignored, and so is a settings file).';
  const list = `Writable: ${at.places.map((p) => p.path).join(", ")}.`;
  const push =
    '`./equin push -m "…"` runs outside only when it is the whole Bash call (no `cd … &&`, no pipe, no redirection, no full path, no backtick or `$(…)` in the message). ';
  const declared = at.pushOutside
    ? ""
    : "If the folder is where a tool of this repository keeps its own state, the user can open it for every agent working here: Settings → Config → projects → this repository → Folders its tools write. ";
  if (writes.length > 0)
    return (
      aboutCall(at.command, at.refusal) +
      `this session's Bash commands, and everything they start, can write only to the session's write list, and ${writes.join(", ")} is outside it (if the command only read it: a folder macOS privacy protects). ` +
      (at.pushOutside && /\bequin push\b/.test(at.command) ? push : "") +
      `${declared}${where} ${list}`
    );
  return (
    aboutCall(at.command, at.refusal) +
    "this session's Bash commands run sandboxed, and \"Operation not permitted\" usually comes from it. Inside, a command cannot: write outside the session's write list; run ps or pgrep, or signal a process it did not start; start Chromium itself (an e2e script using withBrowser gets one from outside). " +
    (at.pushOutside ? push : "") +
    `${declared}${where} ${list}`
  );
}

/**
 * What a refusal's record is grouped by: the folder a refused write aimed at
 * (`~/Downloads` for anything below it, `~` for an entry directly in the
 * home, `/usr/local`), so a loop writing a thousand files there is one row —
 * or `none` for a refusal naming no write.
 */
export function refusalPlaceOf(
  refusal: SandboxRefusal,
  places: readonly WritePlace[],
  home: string,
): string {
  const [first] = refusedWrites(refusal, places);
  if (first === undefined) return "none";
  if (within(first, home)) {
    const below = first
      .slice(home.length + 1)
      .split("/")
      .filter(Boolean);
    // The last segment is the entry itself; the folder is what holds it.
    return below.length <= 1 ? "~" : `~/${below[0]!}`;
  }
  const folders = first.split("/").filter(Boolean).slice(0, -1);
  return `/${folders.slice(0, 2).join("/")}`;
}
