import { randomBytes } from "node:crypto";
import { isAbsolute } from "node:path";
import { readyNow } from "@plugins/infra/plugins/deps/deps";
import { requestDep } from "@plugins/infra/plugins/deps/server";
import { PLAYWRIGHT_BUNDLE_EXTERNAL } from "@plugins/infra/plugins/deps/plugins/playwright-browser/deps";
import { HttpError } from "@plugins/infra/plugins/endpoints/core";
import { implementMachine } from "@plugins/infra/plugins/endpoints/machine";
import { isRelease } from "@plugins/infra/plugins/paths/core";
import { runTracked } from "@plugins/infra/plugins/runtime-profiler/core";
import { chromium } from "@plugins/infra/plugins/safe-fetch/plugins/browser-fetch/deps";
import {
  defineDaemon,
  type DaemonInstance,
} from "@plugins/infra/plugins/spawn/plugins/daemon/server";
import { bundleDaemon } from "@plugins/infra/plugins/spawn/plugins/daemon/plugins/bundle/server";
import { openOwnedFd } from "@plugins/packages/plugins/owned-fd/core";
import { startOutsideBrowser, type OutsideBrowserDisplay } from "../../core";
import { outsideBrowserBundlesDir, outsideBrowserDir } from "../../data-dirs";
import { sweepEndedLeases } from "./sweep";

/** The lease process's entry, repo-relative: what each launch bundles. */
const LEASE_ENTRY =
  "plugins/infra/plugins/launcher/plugins/agent-sandbox/plugins/outside-browser/bin/lease.ts";

/**
 * How many leases one backend holds at once. A script holds one for its run,
 * and the host-wide `e2e` pool admits 3 runs at a time (plus one
 * layout-geometry suite): far above that, and a bound on what a script asking
 * in a loop can start.
 */
const MAX_LEASES = 8;

export const outsideBrowserLeaseDaemon = defineDaemon({
  name: "agent-sandbox.outside-browser",
  description:
    "One Chromium per sandboxed agent script: a detached process outside the Agent Bash sandbox (where Chromium cannot start) serving the installed Chromium as a Playwright browser server to the script that asked, for as long as that script holds its lease socket open. Launched when a script inside the sandbox asks for a browser.",
  startedBy: "on-demand",
  where: "every-worktree",
  restart: { kind: "never" },
});

/** This backend's live leases. One it launched before a restart is no longer here; it ends with its script all the same. */
const leases = new Map<string, DaemonInstance>();
/** Requests past the bound's check and not yet in {@link leases}: counted, so requests arriving together cannot all pass it. */
let starting = 0;

function drop(lease: string): void {
  const instance = leases.get(lease);
  if (instance === undefined) return;
  leases.delete(lease);
  void runTracked("outside-browser:drop-lease", () => instance.stop());
}

/**
 * Start one lease process for the script listening on `body.holdSocket`.
 * Answers once it is spawned: the lease reports its browser (or why it has
 * none) to the script itself, over that socket.
 */
export const handleStart = implementMachine(
  startOutsideBrowser,
  async ({ body }) => {
    if (isRelease()) {
      throw new HttpError(
        501,
        "The outside browser bundles its lease process from source, and a compiled release has none to bundle.",
      );
    }
    if (!isAbsolute(body.holdSocket)) {
      throw new HttpError(
        400,
        `holdSocket must be an absolute path, got ${body.holdSocket}`,
      );
    }
    if (leases.size + starting >= MAX_LEASES) {
      throw new HttpError(
        429,
        `This backend already holds ${leases.size + starting} outside-browser leases (the bound is ${MAX_LEASES}); each ends when its script does.`,
      );
    }
    starting++;
    try {
      return await startLease(body);
    } finally {
      starting--;
    }
  },
);

async function startLease(body: {
  display: OutsideBrowserDisplay;
  holdSocket: string;
  token: string;
}): Promise<{ lease: string }> {
  {
    // The backend never installs (a ~280 MB download on its event loop): it
    // reads, and asks for the install when the browser is not there yet.
    const installed = await readyNow(chromium);
    if (installed.kind === "failed") {
      throw new HttpError(
        503,
        `Chromium could not be installed: ${installed.message}. Retry with \`./equin deps install chromium\`.`,
      );
    }
    if (installed.kind !== "ready") {
      await requestDep(chromium);
      throw new HttpError(
        503,
        "Chromium is not installed yet — its install (~280 MB, once per machine) was requested. Retry in a minute, or run `./equin deps install chromium`.",
      );
    }
    const lease = `ob-${Date.now().toString(36)}-${randomBytes(4).toString("hex")}`;
    await sweepEndedLeases(await outsideBrowserDir.ensure());
    // Never run from this checkout: main's is a per-commit slot a later build
    // may rewrite or delete under a lease that outlives this backend.
    const bundle = await bundleDaemon({
      entry: LEASE_ENTRY,
      external: PLAYWRIGHT_BUNDLE_EXTERNAL,
      seal: [installed.ready],
      dir: outsideBrowserBundlesDir.path,
    });
    try {
      const pidFile = outsideBrowserDir.file(`${lease}.pid`);
      const logFile = outsideBrowserDir.file(`${lease}.log`);
      // The lease outlives this backend: its output goes to a file, never a
      // pipe of ours. It removes the file when it ends cleanly.
      const output = await openOwnedFd(logFile, "a");
      try {
        const instance = outsideBrowserLeaseDaemon.launchDetached({
          instance: lease,
          argv: [
            process.execPath,
            bundle.entry,
            "--hold",
            body.holdSocket,
            "--token",
            body.token,
            "--display",
            body.display,
            "--pid-file",
            pidFile,
            "--log-file",
            logFile,
          ],
          env: process.env,
          cwd: bundle.dir,
          pidFile,
          outputFd: output,
          // The lease holds its bundle for life: no launch reclaims it under it.
          holdFds: [bundle.inUse],
          onState: (t) => {
            if (t.state === "exited") drop(lease);
          },
        });
        leases.set(lease, instance);
      } finally {
        output.close();
      }
    } finally {
      bundle.inUse.close();
    }
    return { lease };
  }
}
