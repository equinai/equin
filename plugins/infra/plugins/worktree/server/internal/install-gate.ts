import { mkdir, open } from "node:fs/promises";
import { join } from "node:path";
import {
  asAppPath,
  joinAppPath,
} from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import { checkoutAdminDir } from "@plugins/infra/plugins/paths/core";
import {
  flockRelease,
  flockTryShared,
  waitForFlock,
} from "@plugins/packages/plugins/flock/core";
import { exists } from "@plugins/packages/plugins/timed-fs/core";
import { INSTALL_GATE_FILE, INSTALL_STAMP_REL } from "../../core";

// THE INSTALL GATE — the one fact "this checkout is being installed now".
//
// An agent starts in a checkout's files and gets its first prompt while the
// checkout still installs (conversations/workspace/worktree). Its tool calls
// must not run before the install, nor resolve packages into main's
// `node_modules` (no stamp yet: Bun walks up out of the checkout). So the
// install is announced by a kernel lock, not by a run ending:
//
// - `setupWorktree` holds it exclusive from BEFORE it announces the files
//   (`onWritten`) until its install settled — taken inside `setupWorktree`, so
//   no caller can announce the files of an install nobody gates.
// - The guard bootstrap waits on it shared before it judges a call, so a call
//   issued during the install waits for exactly the install, then runs the
//   checkout's own guard. Every Bash call (every `./equin`) passes the guard
//   first, so none races the install either.
// - A flock, so a dead installer (SIGKILL included) frees it: the guard then
//   finds no stamp and falls back as for any uninstalled checkout.

/** Where the checkout's gate lives; `null` when `path` is no git checkout. */
async function gatePath(path: string): Promise<string | null> {
  const admin = await checkoutAdminDir(asAppPath(path));
  return admin === null ? null : joinAppPath(admin, INSTALL_GATE_FILE);
}

/**
 * Hold the install gate of the checkout at `path` (its files already written)
 * until the returned release is called. Waits (in a child, `waitForFlock`) for
 * a guard that holds it shared for an instant.
 */
export async function holdInstallGate(
  path: string,
  signal?: AbortSignal,
): Promise<() => Promise<void>> {
  const gate = await gatePath(path);
  if (gate === null)
    throw new Error(
      `holdInstallGate: ${path} is not a git checkout, so its install cannot be gated`,
    );
  await mkdir(join(gate, ".."), { recursive: true });
  const held = await waitForFlock(gate, { signal });
  return () => held.release();
}

/**
 * Announce a written checkout's files (`onWritten`) and install it, both under
 * its install gate: whoever starts work in the files once
 * they are announced — an agent's tool calls, through its guard — finds the
 * install gated until it settled. Released when the install settled, thrown
 * or not; what follows it (fsmonitor, index refresh) only speeds later reads
 * up and runs ungated.
 */
export async function announceAndInstall<T>(
  wtPath: string,
  onWritten: () => Promise<void>,
  signal: AbortSignal | undefined,
  install: () => Promise<T>,
): Promise<T> {
  const release = await holdInstallGate(wtPath, signal);
  try {
    await onWritten();
    return await install();
  } finally {
    await release();
  }
}

/**
 * Where the checkout's install stands, from disk and the kernel alone:
 * `installing` while someone holds its gate (whatever its stamp says — a
 * re-install is under way), else `installed` with its stamp, else
 * `not-installed`. Read-only, never waits.
 */
export type CheckoutInstall = "installed" | "installing" | "not-installed";

export async function checkoutInstall(path: string): Promise<CheckoutInstall> {
  const gate = await gatePath(path);
  if (gate !== null && (await gateHeld(gate))) return "installing";
  return (await exists(join(path, INSTALL_STAMP_REL)))
    ? "installed"
    : "not-installed";
}

/** Whether someone holds `gate` exclusive: a shared try that fails. ENOENT: never held. */
async function gateHeld(gate: string): Promise<boolean> {
  let file;
  try {
    // "r": never creates it — a gate nobody ever took is not held.
    file = await open(gate, "r");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw err;
  }
  try {
    if (!flockTryShared(file.fd)) return true;
    flockRelease(file.fd);
    return false;
  } finally {
    await file.close();
  }
}
