/**
 * The install gate's file, in a checkout's admin dir (`checkoutAdminDir`,
 * infra/paths: inside its git dir, so no checkout of the code carries it).
 * Held exclusive by `setupWorktree` while it installs the checkout; the guard
 * bootstrap (`guards/bin/bootstrap.ts`, which may import nothing) waits on it
 * shared before it judges a call — its copy is pinned to this one by
 * `bootstrap.test.ts`.
 */
export const INSTALL_GATE_FILE = "install-gate.lock";

/**
 * `ensureDeps`' install stamp (the CLI bootstrap's `STAMP_REL`), relative to a
 * checkout's root: removed before every install, written once one fully
 * succeeded — so its presence means a complete install. A copy, because
 * `server` may not import `cli`; `guards/bin/bootstrap.test.ts` pins the two.
 */
export const INSTALL_STAMP_REL = "node_modules/.equin-deps";

/**
 * `ensureDeps`' install lock (the CLI bootstrap's `INSTALL_LOCK_REL`), in a
 * checkout's root: held by every `./equin` that installs. A copy, because
 * `server` may not import `cli`; `guards/bin/bootstrap.test.ts` pins the two.
 */
export const INSTALL_LOCK_REL = ".install.lock";
