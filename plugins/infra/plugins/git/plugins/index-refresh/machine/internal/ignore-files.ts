import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { GIT } from "@plugins/infra/plugins/paths/server";
import { HOME_DIR } from "@plugins/infra/plugins/paths/plugins/data-root-layout/core";
import { spawnCaptured } from "@plugins/infra/plugins/spawn/core";
import { readFile } from "@plugins/packages/plugins/timed-fs/core";
import type { IgnoreFilesReader } from "../../server/internal/ignore-files";

// Where the global ignore file is, per repo (its common dir), as last asked of
// git. Kept so the check spawns nothing while the cache is usable — nearly
// always; a cache that looks refused has it asked again before it is believed.
// So `core.excludesFile` pointed elsewhere while this backend runs is missed
// until the next one, unless the file it named changes too.
const excludesFileOf = new Map<string, string | null>();

const CONFIG_TIMEOUT_MS = 60_000;

export const ignoreFilesOnDisk: IgnoreFilesReader = {
  async match(wtPath, commonDir, cache) {
    const infoExclude = await ignoreFileHash(
      join(commonDir, "info", "exclude"),
    );
    if (infoExclude !== cache.infoExclude) return false;
    const known = excludesFileOf.get(commonDir);
    if (
      known !== undefined &&
      (await ignoreFileHash(known)) === cache.excludesFile
    ) {
      return true;
    }
    const path = await askExcludesFile(wtPath);
    excludesFileOf.set(commonDir, path);
    return (await ignoreFileHash(path)) === cache.excludesFile;
  },
};

/** `core.excludesFile` as git reads it, else its default; null: set to none. */
async function askExcludesFile(wtPath: string): Promise<string | null> {
  const argv = [
    GIT,
    "-C",
    wtPath,
    "config",
    "--type=path",
    "--get",
    "core.excludesFile",
  ];
  const r = await spawnCaptured(argv, {
    wait: { layer: "git:config" },
    timeoutMs: CONFIG_TIMEOUT_MS,
  });
  // 1: not set.
  if (r.timedOut || (r.exitCode !== 0 && r.exitCode !== 1)) {
    throw new Error(
      `${argv.join(" ")} ${r.timedOut ? "timed out" : `failed (${r.ended})`}: ${r.stderr.trim() || "<no stderr>"}`,
    );
  }
  if (r.exitCode === 1) {
    const configHome = process.env.XDG_CONFIG_HOME || join(HOME_DIR, ".config");
    return join(configHome, "git", "ignore");
  }
  const value = r.stdout.replace(/\n$/, "");
  return value === "" ? null : resolve(wtPath, value);
}

/**
 * The hash git records for an ignore file (`add_patterns`): the blob id of its
 * text plus one newline, or of the empty blob; null when there is none it can read.
 */
async function ignoreFileHash(path: string | null): Promise<string | null> {
  if (path === null) return null;
  let text: Uint8Array;
  try {
    text = await readFile(path);
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException;
    // EACCES: git warns and goes on without the file.
    if (code === "ENOENT" || code === "ENOTDIR" || code === "EACCES") {
      return null;
    }
    throw err;
  }
  const size = text.byteLength === 0 ? 0 : text.byteLength + 1;
  const hash = createHash("sha1").update(`blob ${size}\0`).update(text);
  if (size > 0) hash.update("\n");
  return hash.digest("hex");
}
