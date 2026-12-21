import { mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { lstat, readdir } from "@plugins/packages/plugins/timed-fs/core";

export interface ExtractOptions {
  /**
   * Which members to extract, as `Bun.Glob` patterns over their paths inside
   * the archive (`*` does not cross `/`). Each pattern must match at least one
   * member, as each member named to `unzip` / `tar` must exist. Every member
   * when omitted. No `!` patterns.
   */
  readonly glob?: string | readonly string[];
  /**
   * Leading path components to drop, as `tar --strip-components`: a member
   * `pkg-1.0/bin/x` lands at `bin/x` with `strip: 1`. Members no deeper than
   * that are dropped.
   */
  readonly strip?: number;
}

/**
 * Extracts a zip, tar or tar.gz on disk into `into` (created when missing), in
 * process through `Bun.Archive`: no host `unzip` / `tar`, which a minimal Linux
 * host lacks. Permissions (exec bits) and mtimes are the archive's; zip members
 * are CRC-checked. Throws when a glob pattern matches no member.
 *
 * Not what tar does (Bun 1.5; on the Backlog page): tar.xz is not read (gzip
 * only), and a hardlink entry, an absolute symlink and a symlink leading out
 * of the tree are skipped without a word — relative in-tree symlinks are kept.
 * Every archive extracted here was checked to give the same files as
 * `unzip` / `tar` did; check a new one too. Returns the number of entries
 * written (summed over the patterns).
 */
export async function extractArchive(
  archive: string,
  into: string,
  opts: ExtractOptions = {},
): Promise<number> {
  const strip = opts.strip ?? 0;
  if (!Number.isInteger(strip) || strip < 0) {
    throw new Error(
      `extractArchive: strip must be a whole number, got ${strip}`,
    );
  }
  const patterns: readonly (string | undefined)[] =
    opts.glob === undefined
      ? [undefined]
      : typeof opts.glob === "string"
        ? [opts.glob]
        : opts.glob;
  for (const p of patterns) {
    if (p?.startsWith("!")) {
      throw new Error(
        `extractArchive: glob ${JSON.stringify(p)} excludes; name what to extract`,
      );
    }
  }
  const source = new Bun.Archive(Bun.file(archive));
  const extractAll = async (dest: string): Promise<number> => {
    let total = 0;
    // One extract per pattern, so a pattern matching nothing is told apart
    // from one whose siblings matched.
    for (const glob of patterns) {
      const count = await source.extract(
        dest,
        glob === undefined ? {} : { glob },
      );
      if (count === 0) {
        throw new Error(
          `extractArchive: ${archive} holds no member matching ${JSON.stringify(glob ?? "**")}`,
        );
      }
      total += count;
    }
    return total;
  };
  await mkdir(into, { recursive: true });
  if (strip === 0) return extractAll(into);
  // No strip option in Bun.Archive: extract into a sibling of `into` (on the
  // same filesystem, so the hoist is renames; outside it, so a killed run
  // leaves nothing in the payload), then hoist what sits `strip` levels down.
  const staging = await mkdtemp(`${into}.extract-`);
  try {
    const count = await extractAll(staging);
    await hoist(staging, strip, into);
    return count;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

async function hoist(dir: string, depth: number, into: string): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const from = join(dir, entry.name);
    if (depth === 0)
      await place(from, entry.isDirectory(), join(into, entry.name));
    else if (entry.isDirectory()) await hoist(from, depth - 1, into);
  }
}

/** Moves `from` to `to` as tar writes a member: a directory merges into one already there, anything else replaces it. */
async function place(from: string, isDir: boolean, to: string): Promise<void> {
  const existing = await lstat(to).catch((err: unknown) => {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  });
  if (existing === null) return rename(from, to);
  if (isDir && existing.isDirectory()) {
    for (const entry of await readdir(from, { withFileTypes: true })) {
      await place(
        join(from, entry.name),
        entry.isDirectory(),
        join(to, entry.name),
      );
    }
    return;
  }
  await rm(to, { recursive: true, force: true });
  await rename(from, to);
}
