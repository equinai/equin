import { availableParallelism } from "node:os";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { defineDep, type Ready } from "@plugins/infra/plugins/deps/deps";
import {
  download,
  downloadedFile,
} from "@plugins/infra/plugins/deps/plugins/download/deps";
import { kernelOrgMirrorsService } from "../../core";

/** The git release the daemons run: the first with a bounded cookie wait is 2.55. */
export const FSMONITOR_GIT_VERSION = "2.56.1";

const TARBALL = `git-${FSMONITOR_GIT_VERSION}.tar.xz`;

/**
 * git built from its pinned source release, run ONLY as the checkouts'
 * fsmonitor daemon (`git fsmonitor--daemon`); every other git stays the
 * system's.
 *
 * Why: a daemon answers a read only once it has seen, through FSEvents, a
 * cookie file it wrote for that read, so a read never misses a change still
 * queued in the OS. Up to git 2.54 that wait has no bound (Apple Git 2.50.1,
 * the system git, included): when macOS's fseventsd falls behind, every read
 * of the checkout waits as long as fseventsd does. Measured 2026-11-30, with
 * fseventsd at 59–107 % CPU: a `git status` 109 s in its fsmonitor query
 * (the daemon's client thread in `pthread_cond_wait`), and a build crashed on
 * a status killed after 60 s awake with 0.03 s of CPU. git 2.55 bounds the
 * wait at 1 s, then answers "everything changed", so the read does a full
 * scan instead (correct, ~0.2–5 s) — the same daemon on 2.56.1, same
 * afternoon: no query past 1.2 s.
 *
 * Built with `RUNTIME_PREFIX` (it finds its exec path from its own location,
 * so the install can move), without Rust, gettext, Perl, Python, Tcl/Tk,
 * curl or expat: the daemon needs none of them. ~45 s of `make` on an M-series
 * Mac, ≈20 MB installed. Needs a C toolchain (Xcode Command Line Tools —
 * which the system git itself comes from).
 */
export const fsmonitorGit = defineDep({
  id: "fsmonitor-git",
  owner: "infra/git/fsmonitor",
  description: `git ${FSMONITOR_GIT_VERSION}, built from source, run only as the checkouts' fsmonitor daemon: its cookie wait is bounded (git ≥ 2.55), so a backlogged fseventsd costs a read a full scan instead of blocking it`,
  sizeHint: "≈20 MB",
  source: download({
    service: kernelOrgMirrorsService,
    files: [
      {
        name: TARBALL,
        url: `https://mirrors.edge.kernel.org/pub/software/scm/git/${TARBALL}`,
        // = kernel.org's signed sha256sums.asc for this release.
        sha256:
          "f0b0bf89264b9bd2e1c640363e7529643989da76281600473c50745cd34a607f",
      },
    ],
    derive: {
      version: "1",
      outputs: ["git"],
      run: async (ctx) => {
        const env = { ...process.env };
        const src = join(ctx.dir, `git-${FSMONITOR_GIT_VERSION}`);
        await ctx.run(["tar", "xf", TARBALL], {
          cwd: ctx.dir,
          env,
          timeoutMs: 120_000,
        });
        await ctx.run(
          [
            "make",
            `-j${Math.min(8, availableParallelism())}`,
            `prefix=${join(ctx.dir, "git")}`,
            "RUNTIME_PREFIX=YesPlease",
            "INSTALL_SYMLINKS=YesPlease",
            "NO_RUST=YesPlease",
            "NO_GETTEXT=YesPlease",
            "NO_PERL=YesPlease",
            "NO_PYTHON=YesPlease",
            "NO_TCLTK=YesPlease",
            "NO_CURL=YesPlease",
            "NO_EXPAT=YesPlease",
            "install",
          ],
          { cwd: src, env, timeoutMs: 20 * 60_000 },
        );
        await rm(src, { recursive: true });
        await rm(join(ctx.dir, TARBALL));
      },
    },
  }),
  updates: {
    none: "pinned source release; bump FSMONITOR_GIT_VERSION and its sha256 by hand",
  },
});

/** The installed git (`<prefix>/bin/git`) of a ready `fsmonitor-git`. */
export function fsmonitorGitBinary(
  ready: Ready<typeof fsmonitorGit.source>,
): string {
  return join(downloadedFile(ready, "git"), "bin", "git");
}
