import { afterEach, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { PlatformTag } from "@plugins/release/core";
import {
  binaryPlatforms,
  isForTarget,
  nativeBundling,
  pinnedPackage,
  readPlatformPackages,
} from "./native-packages";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "native-packages-")));
  dirs.push(dir);
  return dir;
}

function write(path: string, body: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    typeof body === "string" || body instanceof Uint8Array
      ? body
      : JSON.stringify(body),
  );
}

/** The header of a native addon for `tag`, padded. */
function addon(tag: PlatformTag): Uint8Array {
  const b = Buffer.alloc(64);
  const arm = tag.endsWith("arm64");
  if (tag.startsWith("linux")) {
    b.writeUInt32BE(0x7f454c46, 0);
    b.writeUInt16LE(arm ? 0xb7 : 0x3e, 18);
  } else {
    b.writeUInt32BE(0xcffaedfe, 0);
    b.writeUInt32LE(arm ? 0x0100000c : 0x01000007, 4);
  }
  return b;
}

function installVariant(root: string, name: string, tag: PlatformTag): void {
  const dir = join(root, "node_modules", name);
  write(join(dir, "package.json"), { name, version: "1.0.0", main: "x.node" });
  write(join(dir, "x.node"), addon(tag));
}

const VARIANTS = {
  "@n/lib-darwin-arm64": { os: "darwin", cpu: "arm64" },
  "@n/lib-linux-x64-gnu": { os: "linux", cpu: "x64" },
  "@n/lib-linux-x64-musl": { os: "linux", cpu: "x64" },
};

/** A darwin-arm64 checkout whose entry imports `@n/lib`, native per platform. */
function checkout(index?: string): string {
  const root = tempDir();
  write(join(root, "bun.lock"), {
    workspaces: {},
    packages: Object.fromEntries(
      Object.entries(VARIANTS).map(([name, meta]) => [
        name,
        [`${name}@1.0.0`, "", meta, "sha512-x"],
      ]),
    ),
  });
  const lib = join(root, "node_modules/@n/lib");
  write(join(lib, "package.json"), {
    name: "@n/lib",
    version: "1.0.0",
    main: "index.js",
    optionalDependencies: Object.fromEntries(
      Object.keys(VARIANTS).map((name) => [name, "1.0.0"]),
    ),
  });
  write(
    join(lib, "index.js"),
    index ??
      Object.keys(VARIANTS)
        .map((name) => `try { exports.b = require("${name}"); } catch {}`)
        .join("\n"),
  );
  installVariant(root, "@n/lib-darwin-arm64", "darwin-arm64");
  write(join(root, "entry.ts"), `import lib from "@n/lib"; console.log(lib);`);
  return root;
}

async function bundle(
  root: string,
  target: PlatformTag,
  staged?: (dir: string, name: string) => void,
) {
  const requested: string[] = [];
  const natives = nativeBundling({
    packages: readPlatformPackages(root),
    target,
    stage: staged
      ? async (pkg) => {
          requested.push(pkg.name);
          const dir = tempDir();
          staged(dir, pkg.name);
          return dir;
        }
      : null,
  });
  const result = await Bun.build({
    entrypoints: [join(root, "entry.ts")],
    outdir: join(root, "out"),
    target: "bun",
    plugins: [natives.plugin],
    metafile: true,
  });
  const embedded = result.outputs
    .map((o) => o.path)
    .filter((p) => p.endsWith(".node"))
    .flatMap(binaryPlatforms);
  return {
    requested,
    embedded,
    verify: () => natives.verify(result.metafile, "the entry"),
  };
}

test("a foreign target's variant is fetched and embedded, the host's is not", async () => {
  const b = await bundle(checkout(), "linux-x64", (dir, name) =>
    installVariant(dir, name, "linux-x64"),
  );
  expect(b.requested).toEqual(["@n/lib-linux-x64-gnu"]);
  expect(b.embedded).toEqual(["linux-x64"]);
  b.verify();
});

test("the host's own variant is embedded from the checkout", async () => {
  const b = await bundle(checkout(), "darwin-arm64");
  expect(b.embedded).toEqual(["darwin-arm64"]);
  b.verify();
});

test("a variant that is not installed fails, naming package and platform", async () => {
  const root = checkout();
  rmSync(join(root, "node_modules/@n/lib-darwin-arm64"), { recursive: true });
  const b = await bundle(root, "darwin-arm64");
  expect(b.verify).toThrow(
    /for darwin-arm64 lacks[^]*@n\/lib-darwin-arm64@1\.0\.0 \(needed by @n\/lib\)/,
  );
});

test("a staged variant holding another platform's binary fails", async () => {
  const b = await bundle(checkout(), "linux-x64", (dir, name) =>
    installVariant(dir, name, "linux-arm64"),
  );
  expect(b.verify).toThrow(/@n\/lib-linux-x64-gnu@1\.0\.0/);
});

test("a package that computes its variant's name fails instead of passing unseen", async () => {
  const b = await bundle(
    checkout(`exports.b = require("@n/lib-" + process.platform);`),
    "linux-x64",
    () => {},
  );
  expect(b.requested).toEqual([]);
  expect(b.verify).toThrow(/@n\/lib-linux-x64-gnu@1\.0\.0/);
});

test("a package with no variant for the target fails", async () => {
  const b = await bundle(checkout(), "darwin-x64", () => {});
  expect(b.verify).toThrow(/@n\/lib publishes no package for darwin-x64/);
});

test("an addon built in place for the host is left out, and fails a foreign target", async () => {
  const root = checkout();
  const own = join(root, "node_modules/own");
  write(join(own, "package.json"), { name: "own", main: "index.js" });
  write(join(own, "index.js"), `module.exports = require("./b.node");`);
  write(join(own, "b.node"), addon("darwin-arm64"));
  write(join(root, "entry.ts"), `import own from "own"; console.log(own);`);
  const foreign = await bundle(root, "linux-x64", () => {});
  expect(foreign.embedded).toEqual([]);
  expect(foreign.verify).toThrow(/own ships addons, and none for linux-x64/);
  const host = await bundle(root, "darwin-arm64");
  expect(host.embedded).toEqual(["darwin-arm64"]);
  host.verify();
});

/** A checkout whose entry imports `own`, which ships a darwin-arm64 addon. */
function ownAddon(
  index: string,
  entry = `import own from "own"; console.log(own);`,
) {
  const root = checkout();
  const own = join(root, "node_modules/own");
  write(join(own, "package.json"), { name: "own", main: "index.js" });
  write(join(own, "index.js"), index);
  write(join(own, "b.node"), addon("darwin-arm64"));
  write(join(root, "entry.ts"), entry);
  return root;
}

test("another platform's addon fails however its import is spelled", async () => {
  for (const root of [
    ownAddon(`exports.b = require("./b");`),
    ownAddon("", `import b from "own/b.node"; console.log(b);`),
    ownAddon(
      `exports.b = require(__dirname + "/" + process.platform + ".node");`,
    ),
    ownAddon(
      `exports.b = require("module").createRequire(__filename)("./b.node");`,
    ),
  ]) {
    const b = await bundle(root, "linux-x64", () => {});
    expect(b.verify).toThrow(/for linux-x64 lacks/);
  }
});

test("an optional extra for one system does not hide a package's own addon", async () => {
  const root = ownAddon(`exports.b = require("./b.node");`);
  const lock = JSON.parse(readFileSync(join(root, "bun.lock"), "utf8"));
  lock.packages.fsevents = ["fsevents@2.3.3", "", { os: "darwin" }, "x"];
  write(join(root, "bun.lock"), lock);
  write(join(root, "node_modules/own/package.json"), {
    name: "own",
    main: "index.js",
    optionalDependencies: { fsevents: "2.3.3" },
  });
  const b = await bundle(root, "linux-x64", () => {});
  expect(b.verify).toThrow(/own ships addons/);
});

test("a folder under a package's own node_modules without a manifest is that package's", async () => {
  const root = ownAddon(`exports.i = require("./node_modules/inner/i.js");`);
  rmSync(join(root, "node_modules/own/b.node"));
  write(join(root, "node_modules/own/node_modules/inner/i.js"), "exports.x=1;");
  (await bundle(root, "linux-x64", () => {})).verify();
});

test("bun.lock's aliases and nested keys are read", () => {
  const root = tempDir();
  const meta = { os: "linux", cpu: "x64" };
  write(join(root, "bun.lock"), {
    workspaces: {},
    packages: {
      plain: ["plain@1.0.0", "", {}, "x"],
      "old-linux-x64": ["@n/pg-linux-x64@17.1.0", "", meta, "x"],
      "@n/x": ["@n/x@2.0.0", "", meta, "x"],
      "dep/@n/x": ["@n/x@1.5.0", "", meta, "x"],
    },
  });
  const packages = readPlatformPackages(root);
  expect([...packages.keys()]).toEqual(["old-linux-x64", "@n/x"]);
  expect(pinnedPackage(packages, "old-linux-x64")).toMatchObject({
    packageName: "@n/pg-linux-x64",
    version: "17.1.0",
  });
  expect(pinnedPackage(packages, "@n/x", "^1.0.0").version).toBe("1.5.0");
  expect(() => pinnedPackage(packages, "@n/x")).toThrow(/more than one/);
  expect(() => pinnedPackage(packages, "@n/none")).toThrow(/pins no/);
  expect(
    isForTarget(pinnedPackage(packages, "@n/x", "2.0.0"), "linux-x64"),
  ).toBe(true);
});
