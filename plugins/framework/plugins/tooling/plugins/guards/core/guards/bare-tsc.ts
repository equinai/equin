import { CLI_NAME } from "@plugins/framework/plugins/cli/plugins/cli-name/core";
import { defineGuard } from "../define-guard";
import { operandPath } from "../argv";
import { classifyRepo } from "../git-target";
import { nearestPackageHasScriptSync } from "../package-script";
import { findCall, type ShellCall } from "../parse-shell";
import type { BashInput } from "../types";

// Compensates for: an agent's shell can start a whole-repo TypeScript program
// that no host admission sees — agent Bash children are neither admitted nor
// reserved (task-1795648323-aq17ba). `./equin check type-check`
// takes a host CPU grant, is reserved its measured weight, and checks only what
// changed against host-wide stores; a bare `tsc -p .` loads the one ~11k-file
// project from scratch: 4.1–4.5 GB of footprint grown in under 30 s. On
// 2026-11-25 agents ran it 17 times, and every minute the host compressor
// went past 20k decompressions/s (11:35, 12:15, 15:04, 18:21, 22:49 UTC —
// three of them duress episodes) had one running beside an admitted build.
//
// The guard is about the LOAD, not the tool: every command that builds the
// whole repo program is one. tsc; eslint (the root eslint.config.ts sets
// `projectService: true`, so any lint over the checkout builds it); Bun 1.5's
// `bun check` (the root tsconfig: 22,545 files, 2.3 GB peak) and `bun lint
// --type-aware` (18 threads, 5.4 GB peak, 191 s) — both measured 2026-12-21.
// The root package.json's `check` / `lint` scripts route `bun check` / `bun lint`
// through `./equin check type-check` (Bun runs a same-named script in place of
// its own command), so those spellings are admitted and pass here; only the
// ones that skip the script (`--no-script`, or a cwd whose nearest package.json
// is a plugin's, which has no such script) are refused.

/** Flags that only print something: no program is loaded. */
const INFO_FLAGS = new Set([
  "-v",
  "--version",
  "-h",
  "--help",
  "--all",
  "--init",
  "--showConfig",
]);

/** Package runners whose first operand is the bin they run. */
const BIN_RUNNERS = new Set(["npx", "bunx", "pnpx"]);
/** Package managers that run a bin after a subcommand (`npm exec tsc`, `bun x tsc`) — pnpm/yarn also bare (`yarn tsc`). */
const PACKAGE_MANAGERS = new Set(["npm", "pnpm", "yarn", "bun"]);
const RUN_SUBCOMMANDS = new Set(["exec", "x", "dlx", "run"]);
/** Runners' own flags whose value is the next token (`npx -p typescript tsc`). */
const RUNNER_VALUE_FLAGS = new Set([
  "-p",
  "--package",
  "-c",
  "--call",
  "--cwd",
]);
/** A whole-program tool run as a bin: its name, and the script paths that are it. */
interface ProgramBin {
  name: string;
  /** A runner's bin operand naming it, a pinned version included (`tsc@5.6`). */
  bin: RegExp;
  /** A script path that is it (`node_modules/.bin/tsc`, `typescript/lib/tsc.js`). */
  script: RegExp;
}
const TSC: ProgramBin = {
  name: "tsc",
  bin: /^tsc(@.+)?$/,
  script: /(^|\/)(tsc|typescript\/lib\/tsc\.js)$/,
};
const ESLINT: ProgramBin = {
  name: "eslint",
  bin: /^eslint(@.+)?$/,
  script: /(^|\/)(eslint|eslint\/bin\/eslint\.js)$/,
};
/** A source file operand: given one, tsc ignores tsconfig and loads only those files' closure. */
const SOURCE_FILE = /\.[cm]?[jt]sx?$/;

/** Skip a runner's own flags (and `--`) to its first operand's index. */
function firstOperand(args: string[], from = 0): number {
  for (let i = from; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--") continue;
    if (a.startsWith("-")) {
      if (!a.includes("=") && RUNNER_VALUE_FLAGS.has(a)) i++;
      continue;
    }
    return i;
  }
  return args.length;
}

/** The arguments `tool` gets, when `call` runs it; else undefined. */
function binArgs(call: ShellCall, tool: ProgramBin): string[] | undefined {
  const { name, args } = call;
  if (name === tool.name) return args;
  if (BIN_RUNNERS.has(name)) {
    const at = firstOperand(args);
    return tool.bin.test(args[at] ?? "") ? args.slice(at + 1) : undefined;
  }
  if (PACKAGE_MANAGERS.has(name)) {
    let at = firstOperand(args);
    if (RUN_SUBCOMMANDS.has(args[at] ?? "")) at = firstOperand(args, at + 1);
    else if (name === "npm" || name === "bun") {
      // `npm tsc` is not a command; `bun <file>` is a script run.
      return name === "bun" && tool.script.test(args[at] ?? "")
        ? args.slice(at + 1)
        : undefined;
    }
    return tool.bin.test(args[at] ?? "") || tool.script.test(args[at] ?? "")
      ? args.slice(at + 1)
      : undefined;
  }
  if (name === "node") {
    const at = firstOperand(args);
    return tool.script.test(args[at] ?? "") ? args.slice(at + 1) : undefined;
  }
  return undefined;
}

/** The arguments the TypeScript compiler gets, when `call` runs it; else undefined. */
export function tscArgs(call: ShellCall): string[] | undefined {
  return binArgs(call, TSC);
}

/** Bun's own whole-program commands: `bun check` and `bun lint`. */
type BunCommand = "check" | "lint";

/** The Bun command `call` runs and its arguments, when it is `bun check` / `bun lint`. */
function bunCommand(
  call: ShellCall,
): { sub: BunCommand; args: string[]; noScript: boolean } | undefined {
  if (call.name !== "bun") return undefined;
  const at = firstOperand(call.args);
  const sub = call.args[at];
  if (sub !== "check" && sub !== "lint") return undefined;
  const args = call.args.slice(at + 1);
  // Bun takes `--no-script` on either side of the subcommand.
  const noScript =
    call.args.slice(0, at).includes("--no-script") ||
    args.includes("--no-script");
  return { sub, args, noScript };
}

/**
 * Whether Bun runs the package.json script named `sub` in place of its own
 * command: the nearest package.json above `dir` declares it, and `--no-script`
 * is not given (on either side of the subcommand). In an equin checkout that script is type-check's router
 * (`./equin check type-check`, admitted).
 */
function routedToScriptSync(
  sub: BunCommand,
  noScript: boolean,
  dir: string,
): boolean {
  return !noScript && nearestPackageHasScriptSync(dir, sub);
}

/** A `--cwd <dir>` / `--cwd=<dir>` Bun was given, resolved against `cwd`. */
function bunCwd(args: string[], cwd: string): string {
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a.startsWith("--cwd=")) return operandPath(a.slice(6), cwd);
    if (a === "--cwd" && args[i + 1] !== undefined)
      return operandPath(args[i + 1]!, cwd);
  }
  return cwd;
}

/**
 * What the compiler loads: with `-p <dir|file>`, that project; else with source
 * file operands, only those files (and what they import); else the cwd's
 * tsconfig. Each returned path is judged by the checkout it sits in.
 */
function loadedPaths(
  args: string[],
  cwd: string,
  isOperand: (a: string) => boolean = (a) => SOURCE_FILE.test(a),
  valueFlags: ReadonlySet<string> = new Set(),
): string[] {
  const files: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if ((a === "-p" || a === "--project") && args[i + 1] !== undefined)
      return [operandPath(args[i + 1]!, cwd)];
    if (a.startsWith("--project=")) return [operandPath(a.slice(10), cwd)];
    if (valueFlags.has(a)) i++;
    else if (!a.startsWith("-") && isOperand(a)) files.push(a);
  }
  return files.length > 0 ? files.map((f) => operandPath(f, cwd)) : [cwd];
}

/**
 * Each tool's own flags that only print something: no program is built. Per
 * tool, never merged: `--all` only prints for tsc but is a full run of `bun
 * check`, and `--explain` documents a rule for `bun lint` but is an `--aot`
 * report of `bun check`.
 */
const ESLINT_INFO_FLAGS = new Set([
  "-v",
  "--version",
  "-h",
  "--help",
  "--print-config",
  "--env-info",
  "--init",
]);
const BUN_CHECK_INFO_FLAGS = new Set(["-h", "--help", "--help-all"]);
const BUN_LINT_INFO_FLAGS = new Set([
  "-v",
  "--version",
  "-h",
  "--help",
  "--help-all",
  "--rules",
  "--explain",
  "--doctor",
  "--print-config",
  "--init",
  "--env-info",
]);

/** Linter flags whose value is the next token, never a file it lints. */
const LINT_VALUE_FLAGS = new Set([
  "-c",
  "--config",
  "-f",
  "--format",
  "-o",
  "--output-file",
  "--rule",
  "--plugin",
  "--parser",
  "--ext",
  "--global",
  "--ignore-pattern",
  "--ignore-path",
  "--max-warnings",
  "--threads",
  "--concurrency",
  "--changed",
  "--cache-location",
  "--resolve-plugins-relative-to",
  "--report-unused-disable-directives-severity",
  "--native-plugin-rules",
]);
/** `bun check` flags whose value is the next token. */
const CHECK_VALUE_FLAGS = new Set([
  "--threads",
  "--target",
  "--pretty",
  "--explain",
  "--define",
]);

const flagName = (a: string) => a.split("=")[0]!;

const inCheckout = (paths: string[]) =>
  paths.some((p) => classifyRepo(p).kind === "equin");

/** Any operand (a file, a directory, a glob) names what is linted or checked. */
const anyOperand = () => true;

/**
 * The whole-program load `call` starts over an equin checkout outside host
 * admission, named for the refusal; else undefined.
 */
export function wholeProgramLoad(
  call: ShellCall,
  cwd: string,
): string | undefined {
  const at = call.cwd || cwd;
  const tsc = tscArgs(call);
  if (tsc !== undefined) {
    if (tsc.some((a) => INFO_FLAGS.has(a))) return undefined;
    return inCheckout(loadedPaths(tsc, at))
      ? "the TypeScript compiler"
      : undefined;
  }
  const eslint = binArgs(call, ESLINT);
  if (eslint !== undefined) {
    if (eslint.some((a) => ESLINT_INFO_FLAGS.has(flagName(a))))
      return undefined;
    return inCheckout(loadedPaths(eslint, at, anyOperand, LINT_VALUE_FLAGS))
      ? "ESLint with the type-aware config"
      : undefined;
  }
  const bun = bunCommand(call);
  if (bun !== undefined) {
    const { sub, args, noScript } = bun;
    const dir = bunCwd(call.args, at);
    if (routedToScriptSync(sub, noScript, dir)) return undefined;
    const info = sub === "check" ? BUN_CHECK_INFO_FLAGS : BUN_LINT_INFO_FLAGS;
    if (args.some((a) => info.has(flagName(a)))) return undefined;
    if (sub === "lint" && !args.includes("--type-aware")) return undefined;
    const values = sub === "check" ? CHECK_VALUE_FLAGS : LINT_VALUE_FLAGS;
    return inCheckout(loadedPaths(args, dir, anyOperand, values))
      ? `\`bun ${sub}\``
      : undefined;
  }
  return undefined;
}

export const bareTscGuard = defineGuard<BashInput>({
  name: "bare-tsc",
  matcher: "Bash",
  check(input, ctx) {
    const cmd = input.command;
    if (!cmd) return null;
    let tool: string | undefined;
    const offending = findCall(
      cmd,
      (c) => (tool = wholeProgramLoad(c, ctx.cwd)) !== undefined,
      ctx.cwd,
    );
    if (!offending || tool === undefined) return null;
    return {
      blocked: `\`${offending.name} ${offending.args.join(" ")}\` runs ${tool} over an equin checkout outside host admission: it loads the whole repo program.`,
      why: "A checkout's tsconfig is one project (22.5k files with its dependencies' types), and tsc, ESLint (its config is type-aware), `bun check` and `bun lint --type-aware` all load the whole of it from scratch — tsc 4.1–4.5 GB in under 30 s, `bun check` 2.3 GB, `bun lint --type-aware` 5.4 GB on 18 threads — and no host grant sees it coming. Beside a running build that is several GB of new demand at once; the kernel compresses other processes' pages at 1–2 GB/s to supply it, and every git read, Postgres flush and page load on main stalls 3–7 s (the 2026-11-25 duress episodes at 15:05, 18:21 and 22:50 UTC each had a bare tsc running). Compensates for: programs an agent starts from its shell take no host admission (task-1795648323-aq17ba).",
      hint: `Run \`./${CLI_NAME} check type-check\` — the same one program and the type-aware ESLint pass, under a host CPU grant reserved its measured weight, checking only what changed against host-wide stores (it prints each diagnostic with its file and line). Plain \`bun check\` / \`bun lint\` from the checkout root run exactly that (the root package.json routes them). A run over files outside any checkout (a scratch file) is fine; \`--version\` / \`--help\` are not blocked.`,
    };
  },
});
