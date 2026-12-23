import {
  isLimitOperation,
  namesPath,
  refusalLines,
  type SandboxRefusal,
} from "./refusal";

// Whether a refusal the output words really happened to this call. Text alone
// cannot say: a transcript, a log or a test's fixture printed by `cat` holds
// the same lines (report-1797982535-2mguk1 counted the reading of its own
// transcript). The kernel can: it logs each thing it denies a process, with
// the path, readable from outside the sandbox (measured 2026-12-23,
// macOS 27.2: `mkdir`, `touch`, a zsh redirection, a socket's bind and `ps`,
// repeats included; a `cat` of such lines logs none).

/**
 * What the files the agent process has the kernel deny it start with, to know
 * the log has caught up (runtime-sdk's `sandbox-denials.ts`). Any agent's, so
 * none is ever evidence of a refusal.
 */
export const DENIAL_MARKER = "/private/tmp/equin-denial-marker-";

/** One thing the kernel denied a process. */
export interface KernelDenial {
  /** The name of the process it denied (`touch`, `zsh`). */
  process: string;
  /** `file-write-create`, `forbidden-exec-sugid`, … */
  operation: string;
  /** What it was denied (a path, a name), when the record says. */
  target: string | null;
}

// `Sandbox: touch(24068) deny(1) file-write-create /Users/x/y`, and the same
// after `System Policy: ` for what macOS refuses any process (/usr, a folder
// privacy protects). A repeat may read `1 duplicate report for Sandbox: …`.
const DENIAL =
  /^(?:\d+ duplicate reports? for )?(?:Sandbox|System Policy): (.+)\(\d+\) deny\(\d+\) (\S+)(?: (.+))?$/;

/** The denials in what `log show --style ndjson` printed. Throws on a line that is not JSON. */
export function parseKernelDenials(ndjson: string): KernelDenial[] {
  const denials: KernelDenial[] = [];
  for (const line of ndjson.split("\n")) {
    if (line.trim() === "") continue;
    const { eventMessage } = JSON.parse(line) as { eventMessage?: unknown };
    // The closing line (`{"count":…,"finished":1}`) has no message.
    if (typeof eventMessage !== "string") continue;
    const match = DENIAL.exec(eventMessage.split("\n")[0]!);
    if (match)
      denials.push({
        process: match[1]!,
        operation: match[2]!,
        target: match[3]?.trim() ?? null,
      });
  }
  return denials;
}

/**
 * What stops a command, as opposed to what programs are denied all the time
 * and do not notice (`sysctl-read`, `system-info`, `process-info-…`, reads).
 */
const STOPPING =
  /^(?:file-write|network-bind|network-outbound|forbidden-exec|process-exec|signal|system-sched|mach-register)/;

const MAX_PATHS = 5;

/** macOS's `/tmp`, `/var` and `/etc` are links into `/private`: the kernel spells the target, a tool either. */
function unlinked(path: string): string {
  return path.startsWith("/private/") ? path.slice("/private".length) : path;
}

function dirOf(path: string): string {
  return path.slice(0, path.lastIndexOf("/"));
}

/** The words of `text` a path can be: quoted whole, or bare up to a blank or a separator. */
function wordsOf(text: string): string[] {
  const quoted = [...text.matchAll(/'([^'\n]+)'|"([^"\n]+)"/g)].map(
    (m) => (m[1] ?? m[2])!,
  );
  return [...quoted, ...text.split(/[\s'"`:;,=<>|&()]+/)].filter(
    (w) => w !== "",
  );
}

/**
 * Whether `denial` is about a path `text` names. An absolute one is compared
 * whole; a refused write also when it is a hidden file beside it named after it
 * (`sed -i`'s temp file, `.!123!name`), or, for a path spelled another way (relative, `~/x`, `$D/x`, through a
 * link),
 * by its last segment. Never a read by its name alone: some process is always
 * denied one called `config`.
 */
function isAbout(denial: KernelDenial, text: string): boolean {
  if (denial.target === null || !denial.target.startsWith("/")) return false;
  const target = unlinked(denial.target);
  const write = denial.operation.startsWith("file-write");
  const name = target.slice(target.lastIndexOf("/") + 1);
  // A name with a blank is no one word unless it was quoted.
  if (write && /\s/.test(name) && text.includes(name)) return true;
  return wordsOf(text).some((word) => {
    const last = word.slice(word.lastIndexOf("/") + 1);
    const path = unlinked(word);
    if (path === target) return true;
    if (!write || last === "") return false;
    const temp =
      dirOf(path) === dirOf(target) &&
      name.startsWith(".") &&
      name.endsWith(`!${last}`);
    return last === name || temp;
  });
}

/** One Bash call whose output words a refusal, and what the kernel denied meanwhile. */
interface RefusedCall {
  refusal: SandboxRefusal;
  output: string;
  failed: boolean;
  command: string;
  denials: readonly KernelDenial[];
}

/** zsh's own line, and what it is about: a program it may not run (`ps`), or a redirection's file. */
const SHELL_LINE = /^(?:\(eval\)|zsh):\d+: operation not permitted: (.+)$/i;
/** Python's own error line, which names no tool. */
const PYTHON_LINE = /^PermissionError: \[Errno 1\]/;
/** A program of the system, where the set-uid ones are. */
const PROGRAM = /^\/(?:usr\/)?(?:s?bin|libexec)\//;
const EXEC = /^(?:forbidden-exec|process-exec)/;

/** Whether `line` was written by the process `name`: the tool it starts with, a script's shell, zsh or Python by their own wording. */
function isLineOf(line: string, name: string): boolean {
  if (SHELL_LINE.test(line)) return name === "zsh";
  if (PYTHON_LINE.test(line)) return /^python/i.test(name);
  if (/: line \d+: /.test(line)) return /^(?:ba|z|da|k)?sh$/.test(name);
  const tool = line.slice(0, line.indexOf(":"));
  return tool.slice(tool.lastIndexOf("/") + 1) === name;
}

/**
 * Whether `denial`, whose record names no file, is the one `line` words. The
 * process must be the line's, and that is not enough (any agent's shell is
 * zsh): the line must not be about a file, whose own record names it.
 *
 * - a program's path, or zsh's line about a bare word (`ps`): an exec;
 * - `kill`: a signal, by any process;
 * - else what stopped the tool (`taskpolicy: setpriority(): …`, a `ping`).
 */
function isStopOf(denial: KernelDenial, line: string): boolean {
  const { operation, process } = denial;
  if (operation.startsWith("file-") || !STOPPING.test(operation)) return false;
  if (operation === "signal" && /\bkill\b/.test(line)) return true;
  if (!isLineOf(line, process)) return false;
  const paths = wordsOf(line).filter((w) => w.startsWith("/"));
  if (EXEC.test(operation) && paths.some((w) => PROGRAM.test(w))) return true;
  const shell = SHELL_LINE.exec(line);
  if (shell) return EXEC.test(operation) && !shell[1]!.includes("/");
  return paths.every((w) => PROGRAM.test(w));
}

/** What the kernel recorded about each refusal line of a call; none for a line it holds nothing about. */
function recordedLines(
  at: RefusedCall,
): { line: string; denials: KernelDenial[] }[] {
  const denials = at.denials.filter(
    (d) => !d.target?.startsWith(DENIAL_MARKER),
  );
  return refusalLines(at.output, at.failed).map((line) => {
    const about = denials.filter((d) => isAbout(d, line));
    if (about.length > 0) return { line, denials: about };
    const stops = denials.filter((d) => isStopOf(d, line));
    if (stops.length > 0) return { line, denials: stops };
    // A line naming no path may be about one the command names.
    return {
      line,
      denials: namesPath(line)
        ? []
        : denials.filter((d) => isAbout(d, at.command)),
    };
  });
}

/**
 * Whether the record already holds every refusal the call words, so that
 * nothing more has to arrive to answer ({@link confirmedRefusal} answers it).
 */
export function refusalRecorded(at: RefusedCall): boolean {
  return recordedLines(at).every((l) => l.denials.length > 0);
}

/**
 * The refusal worded by a call's output, as the kernel's record of the call's
 * own time confirms it, or `null`: the output only quotes one. The record is
 * the whole machine's and does not say whose call a denial was, so each line
 * is matched to denials about it. Paths and operation are then the kernel's; a
 * file or a socket wins over a limit, since only a call refused nothing but
 * limits has nothing worth a record.
 *
 * A line that names no path and matches nothing (Node's `spawn EPERM`) while the
 * kernel stopped some process may be real or quoted: a refusal with no
 * `operation`, never a guess from someone else's denial.
 */
export function confirmedRefusal(at: RefusedCall): SandboxRefusal | null {
  const lines = recordedLines(at);
  const matched = lines.flatMap((l) => l.denials);
  const settable = matched.find((d) => !isLimitOperation(d.operation));
  if (settable !== undefined) {
    const paths = new Set(
      matched.flatMap((d) => (d.target?.startsWith("/") ? [d.target] : [])),
    );
    return {
      line: at.refusal.line,
      paths: [...paths].slice(0, MAX_PATHS),
      operation: settable.operation,
    };
  }
  const unknown =
    lines.some((l) => l.denials.length === 0 && !namesPath(l.line)) &&
    at.denials.some(
      (d) => STOPPING.test(d.operation) && !d.target?.startsWith(DENIAL_MARKER),
    );
  if (unknown) return { ...at.refusal, operation: null };
  return matched.length === 0
    ? null
    : { ...at.refusal, operation: matched[0]!.operation };
}
