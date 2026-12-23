import { checkoutWorktreeName } from "@plugins/infra/plugins/paths/core";
import {
  getWorktreeRoot,
  spawnCaptured,
} from "@plugins/infra/plugins/spawn/core";
import type {
  Check,
  CheckContext,
  CheckResult,
} from "@plugins/framework/plugins/tooling/core";
import { bunCheckBuildInfoDir } from "../data-dirs";
import { parseBunCheckOutput } from "./parse";

/**
 * A cold run measured ~24 s wall / ~40 CPU-s (2026-12-21, 18-core Mac); an
 * incremental one a few seconds. The bound is for a wedged `bun check`, not a
 * slow one: past it the run says it never answered (inconclusive), it does not
 * fail.
 */
const TIMEOUT_MS = 600_000;

/**
 * `bun check` uses one thread per core by default. It runs beside the rest of
 * the pass on one grant unit, so it is held to a few.
 */
const THREADS = 4;

const WHY =
  "the repo runs TypeScript 6 (package.json's typescript override holds it below 7 until typescript-eslint supports TS 7, typescript-eslint#10940, and our own compiler-API users are ported); bun check is a TypeScript 7.1 port, so its errors are drift to fix before the move, not a broken build";

/**
 * `ts7:bun-check` — the repo's root tsconfig under Bun's own type checker
 * (`bun check`, a typescript-go port targeting TS 7.1), so code that compiles
 * under TS 6 but not TS 7 is reported on every pass rather than discovered on
 * the day the repo moves. ADVISORY (`Check.advisory`): it never fails the pass,
 * `build` or `push`. `type-check` stays the gate.
 *
 * Under the run's host grant: one unit (a cold run peaks at ~2.3 GB, under one
 * `PER_UNIT_BYTES` quantum), so it is admitted like every heavy child of a
 * check pass — unlike `bun check` typed in a shell, which the `bare-tsc` guard
 * refuses for that reason.
 *
 * Incremental (`-i`), its saved results in a cache data dir per checkout, never
 * in the tree. Keyed on the tree and the running Bun (`bun check` is part of
 * Bun, so a Bun upgrade is a different checker).
 */
const check: Check = {
  id: "ts7:bun-check",
  description:
    "the repo type-checks under TypeScript 7 (bun check over the root tsconfig) — advisory, never fails the pass",
  advisory: { why: WHY },
  heavyChildren: {
    what: "bun check (Bun's TypeScript 7 type checker) over the root tsconfig",
  },
  cacheSignature: () => `bun ${process.versions.bun}`,
  async run(ctx: CheckContext): Promise<CheckResult> {
    const root = await getWorktreeRoot();
    await bunCheckBuildInfoDir.ensure();
    const buildInfo = bunCheckBuildInfoDir.file(
      `${checkoutWorktreeName(root)}.tsbuildinfo`,
    );
    const argv = [
      process.execPath,
      "check",
      // The root package.json's `check` script routes `bun check` to
      // `./equin check type-check`; this is the type checker itself.
      "--no-script",
      "--incremental",
      "--tsBuildInfoFile",
      buildInfo,
      "--no-pretty",
      "--all",
      `--threads=${THREADS}`,
    ];
    const run = await ctx.grant.run(
      () => spawnCaptured(argv, { cwd: root, timeoutMs: TIMEOUT_MS }),
      { units: 1 },
    );
    const output = `${run.stdout}\n${run.stderr}`;
    if (run.timedOut) {
      return {
        ok: false,
        inconclusive: true,
        message: `bun check gave no answer within ${TIMEOUT_MS / 1000} s`,
      };
    }
    const parsed = parseBunCheckOutput(output);
    if (run.exitCode === 0 && parsed.errors.length === 0) return { ok: true };
    if (parsed.errors.length === 0) {
      // A non-zero exit with no diagnostic is bun check itself failing (a bad
      // flag, a crash): said as it is, never read as clean.
      return {
        ok: false,
        message: `bun check exited ${run.exitCode}${run.signalCode ? ` (${run.signalCode})` : ""} without reporting a type error:\n${output.trim().split("\n").slice(-40).join("\n")}`,
      };
    }
    const files = new Set(parsed.errors.map((e) => e.file));
    return {
      ok: false,
      message: `${parsed.errors.length} TypeScript 7 error(s) in ${files.size} file(s) (bun check):\n${parsed.errors.map((e) => e.line).join("\n")}`,
      hint: "Fix each so it compiles under both TypeScript 6 (type-check) and 7 (this check). Common TS 7 differences: a failed overload's error lands on the argument, not the call (move the @ts-expect-error), and readonly `as const` tuples no longer assign to mutable ones.",
    };
  },
};

export default check;
