import { copyFile, mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { realpath, stat } from "@plugins/packages/plugins/timed-fs/core";
import { spawnConfined } from "@plugins/infra/plugins/spawn/plugins/confined/machine";
import type { OfficeExtension, OfficePdfFailureKind } from "../../core";

/**
 * How long one conversion may run: a bound around a third-party program, not
 * a fix for slowness. A normal run is 5–30 s (a 9.4 MB, 7-slide, image-heavy
 * deck took ≈8 s of CPU at background priority on a loaded machine, ≈1.5 s
 * of it the fresh profile); without the window server LibreOffice hangs for
 * ever, which this bound turns into a `timeout` failure.
 */
export const CONVERSION_TIMEOUT_MS = 5 * 60_000;

/**
 * Where soffice's single-instance pipe goes. A unix socket path is at most
 * 104 bytes on macOS, so it is a short folder of its own directly under the
 * real temp root, never inside the work folder (in the data root, too long).
 */
const SOCKET_ROOT = "/private/tmp";

/** What one conversion ended as. */
export type ConversionResult = (
  | { kind: "converted" }
  | { kind: "failed"; failure: OfficePdfFailureKind; message: string }
) & {
  /**
   * What LibreOffice's run cost: awake wall time and CPU time. On a loaded
   * machine the wall time is several times the CPU time (2026-12-20: 21 s and
   * 48 s of wall for ≈8 s of CPU at load 50 on 18 cores), so the two are
   * logged together: a slow run with little CPU waited for the machine.
   */
  ranMs: number;
  cpuMs: number | undefined;
};

/** Longest part of LibreOffice's output kept in a failure message. */
const MESSAGE_MAX = 2000;

/**
 * Convert `source` (an office file of type `ext`) to a PDF written at
 * `target`, with LibreOffice confined (`spawnConfined`): it reads only its
 * own app and `workDir`, writes only `workDir` and its socket folder, reaches
 * no network, and looks up only the two mach services it cannot start
 * without. `workDir` is fresh and removed after, with the LibreOffice profile
 * inside it: one stranger's document never leaves settings for the next.
 * A fresh profile has LibreOffice's defaults — macros run only when signed by
 * a trusted source (High) — and with no network a linked file cannot be
 * fetched.
 *
 * Throws what is not a verdict on the file: a host that cannot confine
 * (`CannotConfineError`), an abort of `signal`, a disk error.
 */
export async function convertToPdf(args: {
  soffice: string;
  app: string;
  source: string;
  ext: OfficeExtension;
  workDir: string;
  target: string;
  signal: AbortSignal;
}): Promise<ConversionResult> {
  const socketDir = await mkdtemp(join(SOCKET_ROOT, "eqlo-"));
  try {
    await mkdir(args.workDir, { recursive: true });
    const work = await realpath(args.workDir);
    const sockets = await realpath(socketDir);
    // Inside the work folder (the only one LibreOffice may read besides its
    // own app), under its real extension: LibreOffice picks its import
    // filter from the name.
    const input = join(work, `in.${args.ext}`);
    await copyFile(args.source, input);
    const outDir = join(work, "out");
    const run = await spawnConfined(
      [
        args.soffice,
        "--headless",
        "--norestore",
        "--convert-to",
        "pdf",
        "--outdir",
        outDir,
        `-env:UserInstallation=${pathToFileURL(join(work, "profile")).href}`,
        // Confined, soffice cannot write /tmp, and would put its pipe at `/`.
        `-env:OSL_SOCKET_PATH=${sockets}`,
        input,
      ],
      {
        readOnly: [args.app],
        workDir: work,
        socketDir: sockets,
        machServices: [
          // Without it soffice aborts at start (AppKit's RegisterApplication).
          "com.apple.coreservices.launchservicesd",
          // Without it soffice hangs for ever, headless or not.
          "com.apple.windowserver.active",
        ],
        timeoutMs: CONVERSION_TIMEOUT_MS,
        signal: args.signal,
      },
    );
    const cost = {
      ranMs: run.ranMs,
      cpuMs:
        run.resourceUsage.cpuTimeMicros === undefined
          ? undefined
          : Math.round(run.resourceUsage.cpuTimeMicros / 1000),
    };
    const pdf = join(outDir, "in.pdf");
    // soffice exits 0 when it could not convert ("Error: source file could
    // not be loaded"): a non-empty PDF is the only success.
    if (await nonEmpty(pdf)) {
      // The work folder is inside the cache folder: one atomic rename.
      await rename(pdf, args.target);
      return { kind: "converted", ...cost };
    }
    const output = `${run.stdout}\n${run.stderr}`.trim();
    if (run.timedOut)
      return {
        kind: "failed",
        failure: "timeout",
        message: `LibreOffice was stopped after ${CONVERSION_TIMEOUT_MS / 60_000} minutes (${run.ended}).`,
        ...cost,
      };
    return {
      kind: "failed",
      failure: "unconvertible",
      message:
        `LibreOffice wrote no PDF (${run.ended})` +
        (output === "" ? "." : `: ${output.slice(-MESSAGE_MAX)}`),
      ...cost,
    };
  } finally {
    await rm(socketDir, { recursive: true, force: true });
  }
}

async function nonEmpty(path: string): Promise<boolean> {
  try {
    return (await stat(path)).size > 0;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw err;
  }
}
