import { defineDep } from "@plugins/infra/plugins/deps/deps";
import { build } from "@plugins/infra/plugins/deps/plugins/build/deps";

/** The C compiler: `$CC` when set, else `cc`, resolved when a command runs. */
const CC = ["sh", "-c", '[ -n "$CC" ] && exec "$CC" "$@"; exec cc "$@"', "cc"];

/** Node's arch names in clang's `-arch` terms (the two macOS has). */
const CLANG_ARCH: Record<string, string> = { arm64: "arm64", x64: "x86_64" };

/**
 * The keeper, compiled from this checkout's `native/` source into the deps
 * cache. macOS only: which processes a program started is read from the
 * responsibility the kernel keeps there.
 */
export const processKeeper = defineDep({
  id: "process-keeper",
  owner: "infra/spawn/keeper",
  description:
    "The native parent `./equin test` runs each test file under, so everything the file started ends with it, detached processes included",
  sizeHint: "≈50 KB",
  source: build({
    inputs: ["plugins/infra/plugins/spawn/plugins/keeper/native/**"],
    tool: { versionArgv: [...CC, "--version"] },
    output: "keeper",
    admission: {
      none: "one ~200 ms compile of one C file, awaited on the way into a test run",
    },
    targets: (target) =>
      target.platform === "darwin" && CLANG_ARCH[target.arch] !== undefined
        ? { ok: true }
        : {
            ok: false,
            reason: `the keeper is macOS-only (arm64 / x64); ${target.platform}/${target.arch} has no responsibility SPI`,
          },
    run: async (ctx) => {
      const arch = CLANG_ARCH[ctx.target.arch];
      if (ctx.target.platform !== "darwin" || arch === undefined)
        throw new Error(
          `the keeper is macOS-only (arm64 / x64), not ${ctx.target.platform}/${ctx.target.arch}`,
        );
      await ctx.run(
        [
          ...CC,
          "-O2",
          "-Wall",
          "-Werror",
          "-std=c11",
          "-arch",
          arch,
          "-o",
          ctx.output,
          "plugins/infra/plugins/spawn/plugins/keeper/native/keeper.c",
        ],
        { cwd: ctx.root, env: { ...process.env }, timeoutMs: 120_000 },
      );
    },
  }),
  bundle: {
    optional: "only `./equin test` runs it, and a released app runs no tests",
  },
  updates: { none: "built from this checkout's own source" },
});
