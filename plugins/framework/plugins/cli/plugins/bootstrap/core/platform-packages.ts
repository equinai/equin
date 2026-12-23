import { PRODUCT_NAME } from "@plugins/framework/plugins/product-name/core";

/**
 * Which platform a package in `bun.lock` is for, read one way: npm's `os` /
 * `cpu` / `libc` rule, asked for this host by the install's own check
 * (`../cli/host-platform-packages.ts`) and for a release's target by
 * `./equin release`. In the pre-install closure: no npm package may be
 * reachable from here.
 */

/** The host as npm's `os` / `cpu` / `libc` fields describe it. */
export interface HostPlatform {
  os: string;
  cpu: string;
  /** `glibc` / `musl` on Linux; `undefined` elsewhere (npm matches no `libc` there). */
  libc: string | undefined;
}

/** The `os` / `cpu` / `libc` metadata of a `bun.lock` package entry. */
export interface PlatformConstraints {
  os?: string | string[];
  cpu?: string | string[];
  libc?: string | string[];
}

export interface Lockfile {
  workspaces: Record<string, WorkspaceEntry>;
  packages: Record<string, unknown[]>;
}

interface WorkspaceEntry {
  name?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}

/**
 * npm's match for one field: a positive list, if any, must name the host, and
 * no `!negated` entry may. An absent field matches every host; a host with no
 * value for the field (libc off Linux) matches only an absent field.
 */
function fieldMatches(
  field: string | string[] | undefined,
  host: string | undefined,
): boolean {
  if (field === undefined) return true;
  const entries = Array.isArray(field) ? field : [field];
  if (host === undefined) return entries.length === 0;
  const positives = entries.filter((e) => !e.startsWith("!"));
  if (entries.includes(`!${host}`)) return false;
  return positives.length === 0 || positives.includes(host);
}

/** Is a package with these constraints one an install on `host` places? */
export function matchesPlatform(
  meta: PlatformConstraints,
  host: HostPlatform,
): boolean {
  return (
    fieldMatches(meta.os, host.os) &&
    fieldMatches(meta.cpu, host.cpu) &&
    fieldMatches(meta.libc, host.libc)
  );
}

/**
 * The metadata object of a `bun.lock` package entry: the first plain object in
 * its tuple (`[ident, registry, meta, integrity]` for an npm package; a
 * workspace entry has none).
 */
export function lockedPlatform(entry: unknown[]): PlatformConstraints {
  const meta = entry.find(
    (e): e is PlatformConstraints =>
      typeof e === "object" && e !== null && !Array.isArray(e),
  );
  return meta ?? {};
}

/** `bun.lock`'s parsed content (JSONC), or a throw naming what it lacks. */
export function asLockfile(parsed: unknown, path: string): Lockfile {
  const lock = parsed as Partial<Lockfile> | null;
  if (
    typeof lock !== "object" ||
    lock === null ||
    typeof lock.workspaces !== "object" ||
    typeof lock.packages !== "object"
  ) {
    throw new Error(
      `${PRODUCT_NAME}: ${path} has no "workspaces" / "packages" table — cannot tell which platform packages it names.`,
    );
  }
  return lock as Lockfile;
}
