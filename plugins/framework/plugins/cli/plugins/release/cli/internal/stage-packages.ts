import {
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { toolchainPin } from "@plugins/infra/plugins/paths/core";
import { spawnPassthrough } from "@plugins/infra/plugins/spawn/core";
import { existsSync } from "@plugins/packages/plugins/timed-fs/core";
import type { PlatformTag } from "@plugins/release/core";
import {
  addonsIn,
  binaryPlatforms,
  type PlatformPackage,
} from "../../shared/native-packages";

/**
 * Install packages of a FOREIGN platform and return the dir whose
 * `node_modules/` holds them.
 *
 * **Never into the repo root**: `--os`/`--cpu` re-solve the whole optional set,
 * so a linux install in-tree PRUNES the host's darwin-arm64 natives out of the
 * shared node_modules and breaks the dev cluster.
 *
 * `missing` says what a tree lacks, or null when it is whole. It decides both
 * whether a cached tree may be served and whether a fresh install worked.
 */
export async function stagePackages(opts: {
  tag: PlatformTag;
  packages: readonly PlatformPackage[];
  missing: (dir: string) => string | null;
}): Promise<string> {
  const { tag, packages, missing } = opts;
  const what = `${tag} ${packages.map((p) => p.name).join(", ")}`;
  const deps = Object.fromEntries(
    packages.map((p) => [
      p.name,
      p.name === p.packageName
        ? p.version
        : `npm:${p.packageName}@${p.version}`,
    ]),
  );

  // Keyed on the tag AND the pinned versions, so a dependency bump can never
  // be served a stale tree — and two releases for the same tag share one fetch.
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(JSON.stringify(deps));
  const cacheDir = join(
    tmpdir(),
    "equin-release-natives",
    `${tag}-${hasher.digest("hex").slice(0, 12)}`,
  );
  // Not whole but present ⇒ a poisoned cache: the install half-succeeded, or
  // (the case actually seen) macOS's periodic /var/folders sweep reclaimed the
  // FILES and left the directory skeleton. Re-stage over it.
  if (existsSync(cacheDir)) {
    if (missing(cacheDir) === null) {
      console.log(`  • ${what} (cached): ${cacheDir}`);
      return cacheDir;
    }
    console.log(`  • ${what}: discarding incomplete ${cacheDir}`);
    rmSync(cacheDir, { recursive: true, force: true });
  }

  // bun's install overrides take npm's own `os`/`cpu` spelling, which is exactly
  // the tag's two halves — a split, not a mapping, so nothing is re-derived here.
  const [os, cpu] = tag.split("-") as [string, string];
  const argv = ["bun", "install", `--os=${os}`, `--cpu=${cpu}`];
  console.log(`  • staging ${what} (${argv.join(" ")})`);
  // Populate a scratch dir and rename it into place, so a concurrent release for
  // the same tag can never read a half-installed tree.
  mkdirSync(dirname(cacheDir), { recursive: true });
  const staging = mkdtempSync(`${cacheDir}.tmp-`);
  try {
    writeFileSync(
      join(staging, "package.json"),
      JSON.stringify(
        { name: "equin-release-natives", private: true, dependencies: deps },
        null,
        2,
      ) + "\n",
    );
    const { exitCode } = await spawnPassthrough(argv, {
      cwd: staging,
      // The staging dir is outside the checkout, so the `bun` shim finds no
      // mise.toml above it and refuses ("No version is set for shim: bun"):
      // pin it to this checkout's locked toolchain.
      env: { ...process.env, ...toolchainPin() },
    });
    if (exitCode !== 0) {
      throw new Error(
        `release: ${argv.join(" ")} failed (exit ${exitCode}) staging ${what}`,
      );
    }
    // `bun install` exiting 0 is not proof: a failed postinstall or fetch can
    // pass in silence. A bad tree fails HERE instead of entering the cache.
    const lacking = missing(staging);
    if (lacking !== null) throw new Error(lacking);
    renameSync(staging, cacheDir);
  } catch (err) {
    rmSync(staging, { recursive: true, force: true });
    // A concurrent release winning the rename is the ONE tolerable failure: its
    // tree is equivalent, because the cache key IS the full dependency set.
    // Anything else — a failed install, a bad version — must surface.
    if (!existsSync(join(cacheDir, "node_modules"))) throw err;
  }
  return cacheDir;
}

/** One package the bundler reached: whole when it holds an addon for `tag`. */
export function stageImportedPackage(
  tag: PlatformTag,
  pkg: PlatformPackage,
): Promise<string> {
  return stagePackages({
    tag,
    packages: [pkg],
    missing: (dir) => {
      const packageDir = join(dir, "node_modules", pkg.name);
      return existsSync(packageDir) &&
        addonsIn(packageDir).some((f) => binaryPlatforms(f).includes(tag))
        ? null
        : `release: ${pkg.name}@${pkg.version} holds no addon for ${tag} after its install (${packageDir})`;
    },
  });
}
