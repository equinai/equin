import {
  cpuBudget,
  type GrantShare,
} from "@plugins/infra/plugins/host/plugins/host-admission/core";
import { formatBytes } from "@plugins/packages/plugins/proc-rusage/core";
import { inheritedGrant } from "@plugins/infra/plugins/host/plugins/host-admission/server";
import {
  existsSync,
  realpathSync,
  statSync,
} from "@plugins/packages/plugins/timed-fs/core";
import { extname, join, relative, resolve } from "path";
import type { CliAction } from "@plugins/framework/plugins/cli/core";
// The set of extensions this command accepts is READ FROM THE GUARD, not
// re-stated here. The `bun-script` guard denies `bun <file>` for exactly these
// and sends the caller to this command, so the two sets have to be the same
// set — an extension this command refused but the guard denied would leave that
// caller with nowhere to go. One declaration is what makes that unspellable;
// see its docblock. The import sits here, in the deferred implementation, and
// never in `./index.ts`, which `cli:command-declarations-light` measures.
import { MODULE_EXTENSION } from "@plugins/framework/plugins/tooling/plugins/guards/plugins/module-extension/core";
import { isE2eScriptPath } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";
import { SUPERVISED_EXIT_SLEPT_THROUGH } from "@plugins/infra/plugins/jobs/plugins/supervised-job/core";
import { clockStampNow } from "@plugins/packages/plugins/sleep-clock/core";
import { serveBrowserSlot } from "@plugins/infra/plugins/host/plugins/browser-slot/core";
import { withDirectOp } from "@plugins/framework/plugins/cli/plugins/op-runtime/cli";
import {
  readDarwinBackground,
  withForegroundPriority,
} from "@plugins/packages/plugins/spawn-priority/core";
import { pacedHeapEnv } from "@plugins/packages/plugins/heap-pacing/core";
import {
  envEntries,
  envName,
  readEnv,
} from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import {
  getWorktreeRoot,
  spawnPassthrough,
} from "@plugins/infra/plugins/spawn/core";
import { gatewayPortSync } from "@plugins/infra/plugins/launcher/plugins/gateway-port/data-dirs";
import { readScriptPeaks, recordScriptPeak } from "./internal/script-peaks";
import { scriptWeight } from "./internal/script-weight";
import { sleepBehindFailure } from "./internal/sleep-behind-failure";

/**
 * Refuse, naming the path, rather than running something else.
 *
 * Every arm is a case where the alternative is silent: bun would happily
 * execute a directory's `index.ts`, a `.json`, or a file in a sibling checkout.
 * Both paths are printed — the one typed and the one it resolved to — because a
 * path that resolved somewhere unexpected is the whole class of mistake here.
 */
function reject(script: string, abs: string, why: string): never {
  console.error(`Cannot run ${script}\n  resolved to ${abs}\n  ${why}`);
  process.exit(1);
}

/**
 * Whether `abs` sits in this session's own scratch directory (the `SCRATCH`
 * env key the launcher hands an agent's shell). Compared by real path: `/tmp` is
 * `/private/tmp` on macOS, and either spelling must match.
 */
function inOwnScratch(abs: string): boolean {
  const scratch = readEnv("SCRATCH");
  if (!scratch || !existsSync(scratch)) return false;
  const rel = relative(realpathSync(scratch), realpathSync(abs));
  return rel !== "" && !rel.startsWith("..") && !rel.startsWith("/");
}

/**
 * The warning an unlifted script prints when it runs at macOS background
 * priority, or null in the foreground (or on a host with no darwinbg tier).
 */
function darwinbgNote(): string | null {
  if (readDarwinBackground().kind !== "darwinbg") return null;
  return (
    "[./equin run] scheduling tier: darwinbg (macOS background priority, inherited from this session). " +
    "CPU and I/O are throttled: wall times measured by this script are NOT foreground costs " +
    "(a plugin-tree build read about 3× slower) and must not be reported as such."
  );
}

const run: CliAction<[string, string[]], object> = async (script, args) => {
  const root = await getWorktreeRoot();

  // `./equin` cd's to the checkout root before exec'ing the CLI, so
  // `process.cwd()` IS the root here: a relative path is repo-root-relative,
  // which is how scripts are written down everywhere in this repo.
  const abs = resolve(process.cwd(), script);

  if (!existsSync(abs)) reject(script, abs, "no such file");
  if (!statSync(abs).isFile()) reject(script, abs, "not a file");

  // A script in a SIBLING checkout would resolve its dependencies from that
  // checkout's tree — the exact failure this command exists to close, so it
  // must not be reachable through the command that closes it.
  //
  // The one place outside the checkout that IS accepted is the session's own
  // scratch dir (the `SCRATCH` env key), where CLAUDE.md sends every one-off file.
  // It belongs to no checkout, so nothing in it can pull another tree's code;
  // what it lacks is a tree to walk up into, so bun is pointed at THIS one:
  // `NODE_PATH` for its bare npm imports, `--tsconfig-override` for the
  // `@plugins/…` path aliases. Its relative imports (sibling scratch files)
  // resolve as usual; a repo file it imports resolves from its own location,
  // i.e. this checkout.
  const scratch = inOwnScratch(abs);
  const rel = scratch ? abs : relative(root, abs);
  if (!scratch && rel.startsWith("..")) {
    const scratchDir = readEnv("SCRATCH");
    reject(
      script,
      abs,
      `outside this checkout (${root}) and this session's scratch dir ($${envName("SCRATCH")}${scratchDir ? ` = ${scratchDir}` : ", unset"})`,
    );
  }

  if (!MODULE_EXTENSION.test(abs)) {
    const ext = extname(abs);
    reject(
      script,
      abs,
      `not a runnable module — expected a .ts/.tsx/.js/.jsx (or .mts/.cts/.mjs/.cjs) file, got ${ext ? `"${ext}"` : "no extension"}`,
    );
  }

  // We are past `ensureDeps()`, which is the entire point: THIS worktree's
  // `node_modules` now exists and matches this branch's lock, so the child's
  // walk-up finds it before it can reach the main checkout's.
  //
  // `stdin: "inherit"` because the child must be indistinguishable from the
  // script the caller would have run by hand; the default `"ignore"` would be a
  // behavior change hiding in a fd, invisible until a script prompts.
  //
  // EVERY script is an op: it plants the worktree op marker and lands an
  // op-log record, so the Ops views show it and the machine-usage sampler
  // charges its process tree to `agent ops`. The lifecycle is shared with
  // `check` and `test`, see op-runtime/cli/direct-op.ts.
  //
  // An e2e script — one under a plugin's `e2e/` dir, the convention the
  // harness owns — is always ADMITTED: it drives the deployed app with a
  // browser, so it takes one slot of the `e2e` pool. Any other script is kind
  // `script`: it takes the same slot when it opens its first browser
  // (`serveBrowserSlot` below), and is admitted before it starts only when
  // HEAVY: when one of its own recent runs
  // peaked at a quantum of memory or more (`scriptWeight`, from the peak
  // every run reports at exit), it takes that many `cpu` units before it
  // starts, like a check. A script that is neither is recorded
  // but not admitted: no slot to wait for or hold (a one-off data script must
  // not queue behind builds) and no grant handed down, so a `./equin check`
  // it spawns acquires its own; it stays in the session's (darwinbg) tier.
  // Recorded because unrecorded they were invisible: on 2026-11-06 four
  // agent-run `blocking-fs/scripts/inventory.ts` held ~11 GB with nothing
  // naming them (research/2026-11-06-global-host-pressure-by-owner.md).
  // Admitted when heavy because unadmitted heavy scripts were alive 1.4 % of
  // the time and in 38 % of the host's memory-pressure episodes
  // (research/2026-11-24-global-heavy-script-memory-admission.md).
  //
  // An e2e script runs in the FOREGROUND tier, and so does the Chromium it
  // launches (darwinbg is inherited at spawn). An agent session is darwinbg
  // as a whole; left there, its browser ran on the efficiency cores and every
  // wall-clock number the run took — long tasks, long animation frames, a
  // CPU profile's self time — was mostly the renderer waiting to be scheduled:
  // /demo measured 36.5 s of > 50 ms tasks in 30 s with 1.6 s of CPU, against
  // 1.2–1.4 s in the foreground
  // (research/2026-11-06-apps-demo-main-thread-is-scheduling-starvation.md).
  // Lifting here, at the one place an e2e run is admitted, makes every perf
  // script measure what the user's browser would, with no flag to forget. The
  // `e2e` pool bounds what is lifted (two runs host-wide), the same argument
  // that lets a `cpu` grant holder run in the foreground; this process does
  // nothing else while it waits on the script. An unadmitted script has no
  // bound, so it is not lifted; a heavy one holds a `cpu` share, so it is.
  const kind = isE2eScriptPath(rel) ? "e2e" : "script";
  // The script's name in the peak ledger: its repo path — the same script in
  // every checkout — or a scratch script's absolute path.
  const weight =
    kind === "script"
      ? scriptWeight(await readScriptPeaks(rel), cpuBudget().backgroundLimit)
      : null;
  const heavy = weight?.kind === "heavy" ? weight : null;
  // Said only by a run that acquires: nested in another op, the script runs on
  // its parent's grant and waits for nothing.
  if (heavy !== null && inheritedGrant() === undefined)
    console.error(
      `[./equin run] ${rel} peaked at ${formatBytes(heavy.peakBytes)} in a recent run, so it is admitted like a check: ` +
        `it takes ${heavy.units} host memory slot(s) before it starts, and waits for them when the host is short of memory.`,
    );
  // An unlifted script inherits the session's tier, and darwinbg throttles its
  // CPU and I/O: on 2026-11-14 a plugin-tree bench run this way read 1.25–2.1 s
  // for a build that takes 0.29–0.57 s in the foreground, and the false "main
  // costs 4×" cost a whole task. So the tier a script ran at is printed next to
  // its output, before and after, where whoever reads a timing reads it too.
  const tierNote = kind === "script" && heavy === null ? darwinbgNote() : null;
  if (tierNote !== null) console.error(tierNote);
  const opOptions =
    kind === "e2e"
      ? { max: 1, subject: rel }
      : heavy === null
        ? { max: 1, subject: rel, admitted: false }
        : // One process as large as what it runs: it cannot narrow to a short
          // share, so exactly its units or keep waiting.
          // Reserved its own measured peak, whatever units it is granted.
          {
            max: heavy.units,
            subject: rel,
            rigid: true,
            weightBytes: heavy.reserveBytes,
          };
  const outcome = await withDirectOp(kind, opOptions, async (grant, ctx) => {
    // The slot the script's browsers need, whatever its file is called. An e2e
    // run holds one already. A run on a `cpu` share (heavy, or nested in a
    // build, a check or a test) is admitted by it. Any other asks for one when
    // the script opens its first browser, and only then.
    const slot = await serveBrowserSlot(
      kind === "e2e" || grant !== null || ctx.nested
        ? { kind: "held" }
        : { kind: "on-demand", hold: ctx.withBrowserSlot },
    );
    const runScript = async (): Promise<"success" | "failed"> => {
      const spawnScript = (share: GrantShare | null) =>
        spawnPassthrough(
          scratch
            ? [
                process.execPath,
                "--tsconfig-override",
                join(root, "tsconfig.json"),
                abs,
                ...args,
              ]
            : [process.execPath, abs, ...args],
          {
            cwd: root,
            stdin: "inherit",
            // A plain script reports its peak footprint as it exits: the record
            // its next run's admission is decided from.
            ...(kind === "script" ? { peakFootprint: "report" as const } : {}),
            // Paced heap: a script that builds a whole-repo TypeScript program
            // (an inventory, a rename) holds GBs, and JSC sized against the
            // machine's RAM lets it grow ~2.7× before collecting. A small script's
            // heap is far below the pacing size and runs as before.
            env: pacedHeapEnv({
              ...process.env,
              // The gateway the script dials (`servedGatewayPort`, read by any
              // server code it imports — auth central's token route, a
              // namespace URL): this account's, from its port record, as a
              // gateway hands its own port to every child it starts. An agent's
              // shell carries no gateway port, and left unset the script would
              // have no way to know it.
              ...envEntries({ GATEWAY_PORT: String(gatewayPortSync()) }),
              ...(scratch ? { NODE_PATH: join(root, "node_modules") } : {}),
              ...(share === null ? {} : share.env()),
              ...slot.env,
            }),
          },
        );
      // Stamped once admitted: a sleep while queued for a slot cuts nothing.
      const startedAt = clockStampNow();
      const { exitCode, signalCode, resourceUsage } =
        grant === null
          ? await spawnScript(null)
          : // The script is the op's whole work: it is handed the whole share
            // it acquired (an e2e run's carries no cpu units, so its env is
            // empty). Nested, the grant is the parent's, and the script spends
            // one unit of it like any other child.
            await grant.run(
              (share) => withForegroundPriority(() => spawnScript(share)),
              ctx.nested ? {} : { units: grant.units },
            );
      // Unmeasured (killed by a signal before it could report, or not a bun
      // process after all) records nothing: no number is better than a wrong one.
      if (kind === "script" && resourceUsage.peakFootprint.kind === "measured")
        await recordScriptPeak(rel, resourceUsage.peakFootprint.bytes);
      if (tierNote !== null) console.error(`\n${tierNote}`);
      // A signalled child can still report exit 0. Reporting that as success is
      // the absorbed failure this repo bans — the script did not finish, it was
      // killed.
      if (signalCode !== null) {
        console.error(`\n${rel} was killed by ${signalCode}.`);
        return "failed";
      }
      // The exit code is the script's answer (the e2e harness exits 2 for a usage
      // refusal, 1 for failed checks); this command is a wrapper, not a verdict
      // of its own. The exit below reads it back.
      if (exitCode !== 0) {
        // Its one exception: a failure the machine's sleep may have caused.
        const sleptMs = sleepBehindFailure({
          kind,
          exitCode,
          from: startedAt,
          to: clockStampNow(),
        });
        if (sleptMs !== null) {
          console.error(
            `\nINTERRUPTED BY SLEEP: the machine slept ${Math.round(sleptMs / 1000)} s during this run, and browser timeouts count time asleep. ` +
              `The failure above (exit ${exitCode}) proves nothing about the app — run it again.`,
          );
          process.exitCode = SUPERVISED_EXIT_SLEPT_THROUGH;
          return "failed";
        }
        process.exitCode = exitCode;
        return "failed";
      }
      return "success";
    };
    try {
      return await runScript();
    } finally {
      await slot.close();
    }
  });
  // `process.exit` rather than `process.exitCode` alone so a non-zero cannot
  // be overwritten by anything that runs after us.
  if (outcome !== "success") process.exit(process.exitCode ?? 1);
};

export default run;
