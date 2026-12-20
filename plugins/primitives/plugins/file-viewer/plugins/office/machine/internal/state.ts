import { readyNow } from "@plugins/infra/plugins/deps/deps";
import { onDepInstallSettled } from "@plugins/infra/plugins/deps/server";
import { confinement } from "@plugins/infra/plugins/spawn/plugins/confined/machine";
import { serveValue } from "@plugins/network/plugins/live/machine";
import { wallNow } from "@plugins/packages/plugins/deadline/core";
import { isOfficePdfKey, officePdf, type OfficePdfState } from "../../core";
import { libreoffice } from "../../deps";
import { deriveCacheState } from "./cache-state";
import { readCacheListing } from "./cache";

/**
 * Whether this computer can convert at all: the pinned LibreOffice build is
 * macOS on Apple silicon, and a stranger's file is only ever opened confined
 * (`spawnConfined`, which has no unconfined fallback).
 */
async function hostSupport(): Promise<
  { kind: "supported" } | { kind: "unsupported"; reason: string }
> {
  if (process.platform !== "darwin" || process.arch !== "arm64")
    return {
      kind: "unsupported",
      reason: `Slides preview runs LibreOffice for macOS on Apple silicon; this computer is ${process.platform} on ${process.arch}.`,
    };
  const host = await confinement();
  if (host.kind === "none")
    return {
      kind: "unsupported",
      reason: `This computer cannot run LibreOffice confined, and a document is never opened unconfined: ${host.reason}`,
    };
  return { kind: "supported" };
}

/**
 * The state of `key`'s PDF, derived on every read: what the host can do, then
 * whether LibreOffice is installed, then the cache folder (`deriveCacheState`).
 * Nothing is held in memory, so a restart, or another worktree's backend
 * reading the same host-wide cache, answers the same.
 *
 * Never installs: installing is the user's click (`useDepSetup().install`).
 */
export async function readOfficePdfState(key: string): Promise<OfficePdfState> {
  const host = await hostSupport();
  if (host.kind === "unsupported") return host;
  const dep = await readyNow(libreoffice);
  if (dep.kind !== "ready") return { kind: "needs-setup" };
  return deriveCacheState(key, await readCacheListing(key), {
    identity: dep.ready.identity,
    // A source's age against the job hold deadline: a lease that fails
    // open (its holder may be gone), so a sleep may expire it.
    nowMs: wallNow("fail-open-lease"),
  });
}

/**
 * Server side of `file-viewer.office-pdf`. Pushed: the upload, the conversion
 * job, a retry and a settled LibreOffice install each notify — this backend's
 * readers; another worktree's page reading the same key sees the change on
 * its next read (the cache is host-wide, the notify per backend).
 */
export const officePdfServed = serveValue(officePdf, {
  source: "external",
  changes: "notified",
  loader: async ({ key }) => {
    if (!isOfficePdfKey(key))
      throw officePdf.refuse(
        "invalid-key",
        `${JSON.stringify(key)} is not a sha256 (64 lowercase hex characters)`,
      );
    return readOfficePdfState(key);
  },
  // The user's Install ran (or failed): each deck someone is looking at,
  // waiting on `needs-setup`, moves on by push. Per subscribed key: a
  // parameterless `notify()` would recompute the `{}` tuple, which no page
  // reads.
  whileSubscribed: (_params, notify) =>
    onDepInstallSettled(libreoffice, notify),
});
