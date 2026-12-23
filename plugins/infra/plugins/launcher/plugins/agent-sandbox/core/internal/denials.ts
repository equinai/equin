import { refusalLines, type SandboxRefusal } from "./refusal";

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
  /** `file-write-create`, `forbidden-exec-sugid`, … */
  operation: string;
  /** What it was denied (a path, a name), when the record says. */
  target: string | null;
}

// `Sandbox: touch(24068) deny(1) file-write-create /Users/x/y`, and the same
// after `System Policy: ` for what macOS refuses any process (/usr, a folder
// privacy protects). A repeat may read `1 duplicate report for Sandbox: …`.
const DENIAL =
  /^(?:\d+ duplicate reports? for )?(?:Sandbox|System Policy): .+\(\d+\) deny\(\d+\) (\S+)(?: (.+))?$/;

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
      denials.push({ operation: match[1]!, target: match[2]?.trim() ?? null });
  }
  return denials;
}

/**
 * What stops a command, as opposed to what programs are denied all the time
 * and do not notice (`sysctl-read`, `system-info`, `process-info-…`, reads).
 */
const STOPPING =
  /^(?:file-write|network-bind|network-outbound|forbidden-exec|process-exec|signal|mach-register)/;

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

/**
 * The refusal worded by a call's output, as the kernel's record of the call's
 * own time confirms it, or `null`: the output only quotes one. The record is
 * the whole machine's and does not say whose call a denial was, so it must be
 * about what the refusal lines or the command name:
 *
 * - a path of theirs ({@link isAbout}): the refusal's paths are the kernel's;
 * - a program that may not run (`/bin/ps`) or a signal (`kill`): the kernel
 *   names neither;
 * - lines naming no path (Python's bare PermissionError, `ps`): any denial
 *   that stops a command. The one case where another agent's denial during the
 *   call confirms a quoted line; its path is not reported.
 */
export function confirmedRefusal(at: {
  refusal: SandboxRefusal;
  output: string;
  failed: boolean;
  command: string;
  denials: readonly KernelDenial[];
}): SandboxRefusal | null {
  const lines = refusalLines(at.output, at.failed);
  const text = [...lines, at.command].join("\n");
  const denials = at.denials.filter(
    (d) => !d.target?.startsWith(DENIAL_MARKER),
  );
  const paths = new Set(
    denials.filter((d) => isAbout(d, text)).map((d) => d.target!),
  );
  if (paths.size > 0)
    return { ...at.refusal, paths: [...paths].slice(0, MAX_PATHS) };
  const program = lines
    .flatMap(wordsOf)
    .some((w) => /\/(?:s?bin|libexec)\//.test(w));
  const kill = lines.some((l) => /\bkill\b/.test(l));
  const confirmed = denials.some(
    ({ operation }) =>
      (at.refusal.paths.length === 0 && STOPPING.test(operation)) ||
      (program && /^(?:forbidden-exec|process-exec)/.test(operation)) ||
      (kill && operation === "signal"),
  );
  return confirmed ? at.refusal : null;
}
