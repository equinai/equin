import type { Check } from "@plugins/framework/plugins/tooling/core";
import { renderEmptyCollectedDirRegistry } from "@plugins/framework/plugins/tooling/plugins/codegen/core";
import { compositionFilteredRegistries } from "@plugins/framework/plugins/tooling/plugins/codegen/plugins/composition-registries/core";
import { getWorktreeRoot } from "@plugins/infra/plugins/spawn/core";
import { RELEASE_WORKERS } from "@plugins/infra/plugins/launcher/plugins/release-workers/core";
import { platformTagFor } from "@plugins/release/core";
import { withDeadline } from "@plugins/packages/plugins/deadline/core";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  bundleReleaseWorker,
  FIXED_ENTRIES,
  registryRedirectPlugin,
  type RegistryRedirects,
} from "../shared/entrypoints";
import {
  nativeBundling,
  readPlatformPackages,
} from "../shared/native-packages";

/**
 * A release compiles the launcher, pg-start, pgbouncer-start and teardown with
 * `bun build --compile`, which bundles every npm package they reach — and some
 * packages cannot be bundled at all: `playwright-core` requires a
 * `chromium-bidi` that is not installed, so reaching it fails the compile.
 * Twice that surfaced only at deploy time, minutes into a release (2026-08-28
 * through the backend, 2026-10-14 through the launcher reaching the unfiltered
 * deps registry).
 *
 * What a composition contributes reaches these entrypoints only through the
 * composition-filtered registries, which a release resolves to the
 * composition's own. Everything else in their closure is the same for every
 * release, so this check bundles each entrypoint for real — npm resolved, as
 * the compile does — with those registries EMPTY: a failure here is one every
 * release would hit, caught at build time instead.
 */
const fixedEntrypointsBundleCheck: Check = {
  id: "release:fixed-entrypoints-bundle",
  description:
    "the launcher, pg-start, pgbouncer-start and teardown bundle with every npm package resolved (composition registries empty) — what `release` compiles for every composition",
  async run(ctx) {
    const root = await getWorktreeRoot();
    const redirects: RegistryRedirects = new Map(
      (await compositionFilteredRegistries(await ctx.repo())).map(
        ({ def, committed }) => [
        committed,
        {
          kind: "contents",
          // A composition holding nothing has no app to land on.
          contents: renderEmptyCollectedDirRegistry(def.dir, {
            id: "release-check-empty",
            home: null,
              unlisted: [],
              homeAtRoot: false,
          }),
        },
        ],
      ),
    );
    const failures: string[] = [];
    for (const [name, entry] of Object.entries(FIXED_ENTRIES)) {
      const result = await Bun.build({
        entrypoints: [join(root, entry)],
        target: "bun",
        plugins: [registryRedirectPlugin(redirects)],
        // Report, don't throw: the logs ARE the finding.
        throw: false,
      });
      if (!result.success) {
        failures.push(
          `${name} (${entry}):\n    ${result.logs.map(String).join("\n    ")}`,
        );
      }
    }
    if (failures.length === 0) return { ok: true };
    return {
      ok: false,
      message: failures.join("\n  "),
      hint:
        "Find what pulls the unresolvable package in (importClosure's importChain, framework/tooling/import-closure) " +
        "and cut that edge: a host-only feature (Playwright, a dev tool) must not be reachable from a release " +
        "entrypoint except through a composition-filtered registry.",
    };
  },
};

/** A load that neither finishes nor fails within this is reported as stuck. */
const LOAD_MS = 30_000;

/**
 * Load `file` on a Worker thread of this host's own Bun (a release's backend
 * is a compiled one, often on another OS: not covered) and return
 * why it failed, or null once its whole module graph has run. A Worker's own
 * `open` event fires before its entry runs, so a loader imports the file and
 * says when that is done. No frame is sent, so the worker does no work.
 */
async function workerLoadFailure(
  loader: string,
  file: string,
): Promise<string | null> {
  const worker = new Worker(loader, {
    // What a worker host passes (runtime-identity's namespaceArgv): the
    // sentinel declares its namespace from it before anything else.
    argv: ["--namespace", "release-check", file],
  });
  try {
    return await withDeadline(
      new Promise<string | null>((resolve) => {
        worker.onmessage = (e: MessageEvent<{ failure: string | null }>) =>
          resolve(e.data.failure);
        worker.onerror = (e) => resolve(e.message);
        // Exited while loading, with neither: only `close` says so.
        worker.addEventListener("close", () =>
          resolve("the worker exited before it finished loading"),
        );
      }),
      LOAD_MS,
      () =>
        new Error(
          `${file} did not finish loading within ${String(LOAD_MS / 1000)} s`,
        ),
    );
  } finally {
    worker.terminate();
  }
}

const LOADER = `
import(process.argv.at(-1)).then(
  () => postMessage({ failure: null }),
  (err) => postMessage({ failure: String(err?.message ?? err) }),
);
`;

/**
 * A release vendors the backend's Worker entries as files beside the compiled
 * server, and nothing in a checkout runs them from there: until 2026-12-23
 * each one threw as it loaded (`repo-root` refused the directory) and no build
 * said so. So this bundles every one to its place in a throwaway release and
 * loads it.
 *
 * No flaw: `releaseWorkerFile` derives the place from what `repo-root` accepts;
 * what a worker's import graph does at load can only be seen by loading it.
 */
const workersLoadCheck: Check = {
  id: "release:workers-load",
  description:
    "every Worker entry a release vendors (RELEASE_WORKERS) loads from the place the release puts it",
  async run() {
    const root = await getWorktreeRoot();
    const host = platformTagFor(process.platform, process.arch);
    if (!host.ok) return { ok: false, message: host.reason };
    const packages = readPlatformPackages(root);
    const out = await mkdtemp(join(tmpdir(), "equin-release-workers-"));
    try {
      const loader = join(out, "loader.js");
      await writeFile(loader, LOADER);
      const failures = (
        await Promise.all(
          RELEASE_WORKERS.map(async (w) => {
            const { file } = await bundleReleaseWorker(
              root,
              w,
              out,
              nativeBundling({ packages, target: host.tag, stage: null }),
            );
            const failure = await workerLoadFailure(loader, file);
            return failure === null
              ? []
              : [`${w.label} (${w.entry}): ${failure}`];
          }),
        )
      ).flat();
      if (failures.length === 0) return { ok: true };
      return {
        ok: false,
        message: failures.join("\n  "),
        hint:
          "The release's backend would lose this worker. Its modules run at load inside a bundle " +
          "directory, with no checkout around them (infra/paths/repo-root): move what fails out of " +
          "module evaluation, or cut the import that brings it in.",
      };
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  },
};

export default [fixedEntrypointsBundleCheck, workersLoadCheck];
