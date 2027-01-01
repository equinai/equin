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
  /** What the kernel denied (`file-write-create`, `forbidden-exec-sugid`, …); `null` while only the words say it was refused. */
  operation: string | null;
}

/**
 * What a setting of the sandbox opens or closes: files (the write list) and
 * the network (sockets, hosts).
 */
const SETTABLE = /^(?:file-|network-)/;

/** Whether `operation` is one no setting opens: a limit of the sandbox itself. */
export function isLimitOperation(operation: string): boolean {
  return !SETTABLE.test(operation);
}

/**
 * The refusal is a known limit of the sandbox (a set-uid program such as `ps`,
 * a signal, a priority): the agent is told, and there is nothing to correct, so
 * nothing is recorded. Read from what the kernel denied, never from the command.
 */
export function isSandboxLimit(refusal: SandboxRefusal): boolean {
  return refusal.operation !== null && isLimitOperation(refusal.operation);
}

const MAX_PATHS = 5;
const MAX_LINE = 300;

function pathIn(line: string): string | null {
  const quoted = /['"](\/[^'"]+)['"]/.exec(line);
  if (quoted) return quoted[1]!;
  const bare = /(?:^|[\s:])(\/[^\s:'"]+)/.exec(line);
  return bare ? bare[1]! : null;
}

/** Whether a refusal line names an absolute path. */
export function namesPath(line: string): boolean {
  return pathIn(line) !== null;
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
  return {
    paths,
    line: lines[0]!.trim().slice(0, MAX_LINE),
    operation: null,
  };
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

/** How an agent asks the user for `permission`, as the exact call. */
function askCall(permission: string, scope: string): string {
  return `request_permission({ permission: "${permission}", scope: ${scope}, reason: "<why, one line>" })`;
}

/**
 * The way out of any refusal: the user approves the one command and equin runs
 * it outside. Every note ends with a permission to ask for, this one when no
 * narrower one fits.
 */
const RUN_OUTSIDE = `If the task needs the command as it is, ask the user to have it run outside the sandbox: call the tool ${askCall("host.run", '{ command: "<the whole command>" }')}, then end your turn; you are resumed with its exit code and output. Never give the user a command to run.`;

/** What to do instead, for the limits agents meet, and what to ask for when that is not enough ({@link RUN_OUTSIDE} by default). */
const INSTEAD: readonly { on: RegExp; note: string; ask?: string }[] = [
  {
    on: /^(?:forbidden-exec|process-exec)/,
    note: "macOS starts no set-uid program inside it (ps, top, sudo). To follow what you started yourself, use its $!, jobs and wait, and for an ./equin op, ./equin await <op>.",
  },
  {
    on: /^signal/,
    note: "a command can signal only a process it started itself, in that same call.",
    ask: `To stop another one, ask the user: call the tool ${askCall("process.stop", "{ pids: [<pid>, …] }")}, then end your turn; equin stops them once approved and you are resumed with what became of each. Never give the user a command to run.`,
  },
  {
    on: /^system-sched/,
    note: "a command cannot change a scheduling priority (taskpolicy, renice, nice below its own). Run the command without it.",
  },
  {
    on: /^mach-register/,
    note: "a command cannot start Chromium itself. An e2e script using withBrowser gets one from outside.",
  },
];

function limitNote(refusal: SandboxRefusal): string {
  const operation = refusal.operation ?? "";
  const instead = INSTEAD.find(({ on }) => on.test(operation));
  return [
    `the sandbox this session's Bash commands run in refused it (${operation}), and no setting opens that.`,
    instead?.note ?? "",
    instead?.ask ?? RUN_OUTSIDE,
  ]
    .filter((p) => p !== "")
    .join(" ");
}

/** The git commands that write a checkout's files, and may stop between two. */
const GIT_WRITES_TREE =
  /\bgit(?:\s+-[cC]\s+\S+|\s+-\S+)*\s+(?:checkout|switch|restore|merge|cherry-pick|rebase|reset|pull|revert|stash|apply|am)(?![\w-])/;
const GIT_REBASE =
  /\bgit(?:\s+-[cC]\s+\S+|\s+-\S+)*\s+(?:rebase(?![\w-])|pull\b[^|;&\n]*\s(?:--rebase|-r)\b)/;

/**
 * The refusal is of a write the list allows: Claude Code closes files of its
 * own inside a checkout (`.claude/settings.json`, `.claude/skills`, …)
 * whatever the list says, so no folder advice applies.
 */
function isClosedInList(
  refusal: SandboxRefusal,
  places: readonly WritePlace[],
): boolean {
  return (
    refusal.operation?.startsWith("file-write") === true &&
    refusal.paths.length > 0 &&
    refusedWrites(refusal, places).length === 0
  );
}

/** `.githooks/pre-rebase` says the same before a rebase; here one it does not see, or an older checkout. */
function closedInListNote(at: {
  refusal: SandboxRefusal;
  command: string;
  places: readonly WritePlace[];
  pushOutside: boolean;
}): string {
  const files = at.places.filter((p) => p.use === "files");
  // The Write and Edit tools write to the `files` places, and only there.
  const editable = refusedWrites(at.refusal, files).length === 0;
  const git = GIT_WRITES_TREE.test(at.command);
  const parts = [
    `this session's Bash commands cannot write ${at.refusal.paths.join(", ")}: Claude Code keeps some files read-only for Bash even inside a folder that is writable, and no setting opens them.`,
    editable && !git ? "To change one, use the Edit or Write tool." : "",
    git
      ? "git may have stopped half-way: other files can already hold the other side's version, as if you had edited them. Do not commit what it left, and do not repeat the command or run its --abort. Run git status to see what it left, then ask for the git command that finishes or undoes it to be run outside, in this checkout."
      : "",
    at.pushOutside && GIT_REBASE.test(at.command)
      ? 'For a later rebase in a clean checkout: `./equin push -m "…"`, once you may push, rebases by itself outside the sandbox. To rebase without pushing, when only main changed these files, first make main\'s change to them with the Edit or Write tool, `git add` them, check that `git diff refs/remotes/origin/main -- <files>` prints nothing, commit them as a temporary commit, then rebase: git drops that commit.'
      : "",
    RUN_OUTSIDE,
  ];
  return parts.filter((p) => p !== "").join(" ");
}

/**
 * What the agent is told after a refused call: which call it is about, where
 * the file should go, and how to ask the user for a folder outside the list
 * (the `folder.write` permission). For a file Claude Code closes inside the
 * list, what else can change it. With no refused write named, the other things
 * the sandbox refuses.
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
  if (isSandboxLimit(at.refusal))
    return aboutCall(at.command, at.refusal) + limitNote(at.refusal);
  if (isClosedInList(at.refusal, at.places))
    return aboutCall(at.command, at.refusal) + closedInListNote(at);
  const writes = refusedWrites(at.refusal, at.places);
  const where =
    `Put a file only this session needs in $${envName("SCRATCH")} (${at.scratchDir}) and a file meant to last in $${envName("OUTPUT")}/<topic>/ (${at.outputDir}/<topic>/, made with mkdir -p; reuse the topic's folder if it exists). ` +
    "When the file must go in a folder outside the list, ask the user for that folder: call the tool " +
    askCall(
      "folder.write",
      '{ path: "<the folder, as narrow as the task allows>" }',
    ) +
    ", then end your turn; you are resumed with the answer. Nothing you can run widens the list (dangerouslyDisableSandbox is ignored, and so is a settings file).";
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
    "this session's Bash commands run sandboxed, and \"Operation not permitted\" usually comes from it. Inside, a command cannot: write outside the session's write list; run ps or pgrep, or signal a process it did not start (process.stop, below); start Chromium itself (an e2e script using withBrowser gets one from outside). " +
    (at.pushOutside ? push : "") +
    `${declared}${where} ${list} To stop a process you did not start in this call: ${askCall("process.stop", "{ pids: [<pid>, …] }")}. ${RUN_OUTSIDE}`
  );
}

/**
 * What a refusal's record is grouped by, one row per cause:
 *
 * - the folder a refused access aimed at (`~/Downloads` for anything below it,
 *   `~` for an entry directly in the home, `/usr/local`), so a loop writing a
 *   thousand files there is one row;
 * - for a path the write list holds and the sandbox still closes (Claude
 *   Code's own files in a checkout), its first folder below the list's
 *   place: `write list: .claude`, the same in every worktree;
 * - with no path, what the kernel denied (`network-outbound`);
 * - `unconfirmed` when the kernel's log could not say.
 */
export function refusalPlaceOf(
  refusal: SandboxRefusal,
  places: readonly WritePlace[],
  home: string,
): string {
  if (refusal.operation === null) return "unconfirmed";
  const [first] = refusedWrites(refusal, places);
  if (first === undefined) {
    const [inside] = refusal.paths;
    return inside === undefined
      ? refusal.operation
      : `write list: ${folderInList(inside, places)}`;
  }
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

/** The first folder of `path` below the closest place of the list that holds it; deeper ones can be generated names. */
function folderInList(path: string, places: readonly WritePlace[]): string {
  const spelled = listSpelling(path);
  const closest = Math.max(
    ...places
      .map((p) => listSpelling(p.path))
      .filter((p) => within(spelled, p))
      .map((p) => p.length),
  );
  const folders = spelled
    .slice(closest + 1)
    .split("/")
    .filter(Boolean)
    .slice(0, -1);
  return folders[0] ?? ".";
}
