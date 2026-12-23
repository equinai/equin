import { dirname, isAbsolute, join, resolve } from "node:path";
import {
  asLockfile,
  lockedPlatform,
  matchesPlatform,
  type PlatformConstraints,
} from "@plugins/framework/plugins/cli/plugins/bootstrap/core";
import {
  existsSync,
  readFileSync,
  scanGlobSync,
} from "@plugins/packages/plugins/timed-fs/core";
import { isLinuxTag, type PlatformTag } from "@plugins/release/core";

// Which native code a release's bundles hold, derived from what they import.
//
// npm ships native code as one package per platform, and a checkout installs
// only its host's. So a bundle built for another platform finds no variant to
// embed, and Bun leaves the `require` to fail at boot. Nothing here names a
// package to embed: `bun.lock` says which packages are a platform's, and the
// bundler says which of them an entrypoint reaches.

/**
 * Packages that reach the backend with native code a release does NOT take from
 * the bundle, and where it comes from instead. Everything else must be embedded
 * for the target, or the release fails (`NativeBundling.verify`).
 *
 * No flaw: that a package's native half is supplied at run time is a fact about
 * the code calling it, which neither the lockfile nor the import graph holds.
 */
const SUPPLIED_AT_RUN_TIME: Readonly<Record<string, string>> = {
  "@parcel/watcher":
    "vendored as <bundle>/parcel-watcher/watcher.node, which file-watcher loads by path",
};

/**
 * Packages whose native half no release holds yet: a release that bundles one
 * prints the gap instead of failing. Debt only, each with its task.
 */
const KNOWN_MISSING: Readonly<Record<string, string>> = {
  "@anthropic-ai/claude-agent-sdk":
    "the Claude Code the SDK runs is not in the release, so its Claude calls fail there (task-1797991606-4j1x7w)",
};

/** One platform's package, as `bun.lock` pins it. */
export interface PlatformPackage {
  /** The name it is imported and installed under. */
  name: string;
  /** The package itself — another name when `name` is an npm alias. */
  packageName: string;
  version: string;
  constraints: PlatformConstraints;
}

/** Every platform package `bun.lock` pins, by the name it installs under. */
export type PlatformPackages = ReadonlyMap<string, readonly PlatformPackage[]>;

/** `@scope/name` or `name` at the start of a specifier, a lock ident or a path. */
const PACKAGE_NAME = /^(?:@[^/]+\/)?[^/@]+/;

export function readPlatformPackages(root: string): PlatformPackages {
  const path = join(root, "bun.lock");
  const lock = asLockfile(Bun.JSONC.parse(readFileSync(path, "utf8")), path);
  const byName = new Map<string, PlatformPackage[]>();
  for (const [key, entry] of Object.entries(lock.packages)) {
    const constraints = lockedPlatform(entry);
    if (constraints.os === undefined && constraints.cpu === undefined) continue;
    // A nested key is its dependents' chain (`drizzle-kit/esbuild/@esbuild/x`).
    const name = /(?:@[^/]+\/)?[^/]+$/.exec(key)![0];
    const ident = String(entry[0]);
    const packageName = PACKAGE_NAME.exec(ident)![0];
    const pkg = {
      name,
      packageName,
      version: ident.slice(packageName.length + 1),
      constraints,
    };
    const known = byName.get(name) ?? [];
    if (known.some((k) => k.version === pkg.version)) continue;
    byName.set(name, [...known, pkg]);
  }
  return byName;
}

/**
 * The pinned package `name`, in the version `spec` asks for when `bun.lock`
 * holds several. Throws when that is not one package.
 */
export function pinnedPackage(
  packages: PlatformPackages,
  name: string,
  spec?: string,
): PlatformPackage {
  const known = packages.get(name) ?? [];
  const matching =
    known.length > 1 && spec !== undefined
      ? known.filter((k) => Bun.semver.satisfies(k.version, spec))
      : known;
  if (matching.length !== 1) {
    throw new Error(
      `release: bun.lock pins ${matching.length === 0 ? "no" : "more than one"} platform package ${name}${spec === undefined ? "" : `@${spec}`}${known.length > 0 ? ` (it holds ${known.map((k) => k.version).join(", ")})` : ""}`,
    );
  }
  return matching[0]!;
}

/** Is `pkg` the variant a release for `tag` runs? Linux releases target glibc. */
export function isForTarget(pkg: PlatformPackage, tag: PlatformTag): boolean {
  const [os, cpu] = tag.split("-") as [string, string];
  const { constraints } = pkg;
  return matchesPlatform(
    // Packages older than npm's `libc` field say musl in their name only.
    constraints.libc === undefined && /musl/.test(pkg.packageName)
      ? { ...constraints, libc: "musl" }
      : constraints,
    { os, cpu, libc: isLinuxTag(tag) ? "glibc" : undefined },
  );
}

const ELF_CPU: Readonly<Record<number, string>> = {
  0x3e: "x64",
  0xb7: "arm64",
};
const MACH_CPU: Readonly<Record<number, string>> = {
  0x01000007: "x64",
  0x0100000c: "arm64",
};

/** The platforms a native binary's own header says it runs on; none when it is not an ELF or Mach-O file. */
export function binaryPlatforms(file: string): readonly string[] {
  const head = Buffer.alloc(4096);
  readFileSync(file).copy(head);
  const tag = (os: string, cpu: string | undefined) =>
    cpu === undefined ? [] : [`${os}-${cpu}`];
  switch (head.readUInt32BE(0)) {
    case 0x7f454c46: // ELF
      return tag("linux", ELF_CPU[head.readUInt16LE(18)]);
    case 0xcffaedfe: // Mach-O, 64-bit
      return tag("darwin", MACH_CPU[head.readUInt32LE(4)]);
    case 0xcafebabe: // Mach-O, universal: one 20-byte record per CPU
      return Array.from(
        { length: Math.min(head.readUInt32BE(4), 16) },
        (_, i) => MACH_CPU[head.readUInt32BE(8 + i * 20)],
      ).flatMap((cpu) => tag("darwin", cpu));
    default:
      return [];
  }
}

/** The installed package a file belongs to, or null outside `node_modules`. */
function owningPackage(file: string): { name: string; dir: string } | null {
  const marker = "/node_modules/";
  for (
    let at = file.lastIndexOf(marker);
    at > 0;
    at = file.lastIndexOf(marker, at - 1)
  ) {
    const start = at + marker.length;
    const name = PACKAGE_NAME.exec(file.slice(start))?.[0];
    if (name === undefined) continue;
    const dir = file.slice(0, start + name.length);
    // A folder a package ships under its own `node_modules` may be no package.
    if (existsSync(join(dir, "package.json"))) return { name, dir };
  }
  return null;
}

interface PackageManifest {
  name?: string;
  version?: string;
  optionalDependencies?: Record<string, string>;
}

function manifestOf(packageDir: string): PackageManifest {
  return JSON.parse(
    readFileSync(join(packageDir, "package.json"), "utf8"),
  ) as PackageManifest;
}

/** The `.node` files a package ships, its nested packages' excluded. */
export function addonsIn(packageDir: string): string[] {
  return [...scanGlobSync("**/*.node", packageDir)]
    .filter((file) => !file.includes("node_modules/"))
    .map((file) => join(packageDir, file));
}

const escapeRegExp = (s: string): string =>
  s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The part of `Bun.build`'s metafile read here: every file it bundled. */
export interface BundledFiles {
  inputs: Record<string, unknown>;
}

export interface NativeBundling {
  /**
   * Embeds the target's variant of every platform package the entrypoint
   * reaches, and nothing built for another platform.
   */
  plugin: Bun.BunPlugin;
  /**
   * Throws, naming each package and the platform, when a bundled package's
   * native code for the target is neither in the bundle nor supplied at run
   * time. `what` names the bundle. Returns the gaps already known
   * (`KNOWN_MISSING`) that this bundle has, for the release to print.
   */
  verify(metafile: BundledFiles | undefined, what: string): string[];
}

/**
 * One bundle's native code, for `target`. `stage` fetches a package this
 * checkout does not install (the target is not its host) and returns the
 * directory whose `node_modules` holds it; null means the target is the host,
 * whose variants are installed.
 *
 * One per `Bun.build`: `verify` answers for what its `plugin` saw.
 */
export function nativeBundling(opts: {
  packages: PlatformPackages;
  target: PlatformTag;
  stage: ((pkg: PlatformPackage) => Promise<string>) | null;
}): NativeBundling {
  const { packages, target, stage } = opts;
  /** Addons outside any package left out because they are another platform's. */
  const leftOut = new Set<string>();
  /**
   * Packages seen importing native code: Bun lists no input for a module that
   * only re-exports another (`module.exports = require(…)`).
   */
  const importers = new Map<string, string>();

  return {
    plugin: {
      name: "native-packages",
      setup(build) {
        if (packages.size > 0) {
          const names = [...packages.keys()].map(escapeRegExp).join("|");
          build.onResolve(
            { filter: new RegExp(`^(?:${names})(?:/|$)`) },
            async (args) => {
              const name = PACKAGE_NAME.exec(args.path)![0];
              const importer = owningPackage(args.importer);
              if (importer !== null) importers.set(importer.dir, importer.name);
              const pkg = pinnedPackage(
                packages,
                name,
                importer === null
                  ? undefined
                  : manifestOf(importer.dir).optionalDependencies?.[name],
              );
              // A branch the target never takes: left as it is written.
              if (!isForTarget(pkg, target)) {
                return { path: args.path, external: true };
              }
              if (stage === null) return undefined;
              return { path: Bun.resolveSync(args.path, await stage(pkg)) };
            },
          );
        }
        build.onResolve({ filter: /\.node$/ }, (args) => {
          const file = isAbsolute(args.path)
            ? args.path
            : args.path.startsWith(".")
              ? resolve(dirname(args.importer), args.path)
              : null;
          // Absent: the package tries several places, and the default
          // resolver leaves this one to fail at run time.
          if (file === null || !existsSync(file)) return undefined;
          if (binaryPlatforms(file).includes(target)) return undefined;
          const importer = owningPackage(args.importer);
          if (importer === null) leftOut.add(file);
          else importers.set(importer.dir, importer.name);
          return { path: args.path, external: true };
        });
      },
    },

    verify(metafile, what) {
      if (metafile === undefined) {
        throw new Error(`release: the bundler listed no files for ${what}`);
      }
      const bundled = new Map(importers);
      /** Package dirs, and `name@version`s, whose addon for the target is in. */
      const embedded = new Set<string>();
      const missing = [...leftOut].map(
        (file) => `${file} is not built for ${target}`,
      );
      for (const input of Object.keys(metafile.inputs)) {
        // Bun writes paths relative to the working directory.
        const file = resolve(input);
        const owner = owningPackage(file);
        if (owner !== null) bundled.set(owner.dir, owner.name);
        if (!file.endsWith(".node")) continue;
        if (!binaryPlatforms(file).includes(target)) {
          missing.push(`${file} is embedded and is not built for ${target}`);
        } else if (owner !== null) {
          const { name, version } = manifestOf(owner.dir);
          embedded.add(owner.dir).add(`${name}@${version}`);
        }
      }

      const known = new Set<string>();
      for (const [dir, name] of bundled) {
        if (name in SUPPLIED_AT_RUN_TIME) continue;
        const variants = Object.entries(
          manifestOf(dir).optionalDependencies ?? {},
        )
          .filter(([dep]) => packages.has(dep))
          .map(([dep, spec]) => pinnedPackage(packages, dep, spec));
        const needed = variants.filter((v) => isForTarget(v, target));
        const lacking = needed
          .filter((v) => !embedded.has(`${v.packageName}@${v.version}`))
          .map((v) => `${v.name}@${v.version} (needed by ${name})`);
        // Variants for several systems and none for this one: the package does
        // not run there. One system only (`fsevents`) is an extra, not a variant.
        const systems = new Set(variants.map((v) => String(v.constraints.os)));
        if (needed.length === 0 && systems.size > 1) {
          lacking.push(`${name} publishes no package for ${target}`);
        }
        // An addon built in place or picked by a computed path, which the
        // bundler does not follow. A variant itself answers for its importer.
        if (
          systems.size <= 1 &&
          !packages.has(name) &&
          !embedded.has(dir) &&
          addonsIn(dir).length > 0
        ) {
          lacking.push(
            `${name} ships addons, and none for ${target} is embedded`,
          );
        }
        const gap = KNOWN_MISSING[name];
        if (gap === undefined) missing.push(...lacking);
        else for (const l of lacking) known.add(`${l}: ${gap}`);
      }
      if (missing.length > 0) {
        throw new Error(
          `release: ${what} for ${target} lacks native code it would fail without at run time:\n` +
            missing.map((m) => `  - ${m}`).join("\n") +
            `\nA package whose native half reaches the host another way says so in ` +
            `SUPPLIED_AT_RUN_TIME (cli/release/shared/native-packages.ts).`,
        );
      }
      return [...known];
    },
  };
}
