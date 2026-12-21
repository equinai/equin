import type { AssetMirror } from "./mirror";

/**
 * Prewarm contribution: the files the release pipeline bakes into the bundle
 * for offline cold start — a pinned subset of one mirror's files.
 *
 * A plugin drops a `prewarm/index.ts` default-exporting
 * `defineAssetMirrorPrewarm({ mirror, files? })`. Codegen discovers it (via the
 * `defineCollectedDir("prewarm")` marker in this plugin's core) into
 * `core/prewarm.generated.ts`; a composition build emits the closure-filtered
 * `core/prewarm.composition.<name>.generated.ts` the release runner reads.
 *
 * The descriptor carries the mirror itself (no live registry), so the release
 * runner reads it without booting the server, and downloads from the same
 * remote — under the same declared service — the mirror serves from. `files`
 * maps each name to its pin.
 */
export interface AssetMirrorPrewarm {
  readonly mirror: AssetMirror;
  readonly files: Readonly<Record<string, string>>;
}

/**
 * Declare the files of `mirror` to pre-warm into release bundles — every file
 * it pins when `files` is omitted. Default-export the result from a plugin's
 * `prewarm/index.ts`. A name the mirror does not pin throws at module eval.
 */
export function defineAssetMirrorPrewarm<F extends string>(spec: {
  mirror: AssetMirror<F>;
  files?: readonly NoInfer<F>[];
}): AssetMirrorPrewarm {
  const { mirror } = spec;
  const pinned = mirror.source.files as Record<string, string>;
  if (spec.files === undefined) return { mirror, files: pinned };
  const files: Record<string, string> = {};
  for (const name of spec.files) {
    if (!Object.hasOwn(pinned, name)) {
      throw new Error(
        `[asset-mirror:${mirror.source.id}] prewarm names "${name}", which the mirror does not pin`,
      );
    }
    files[name] = pinned[name]!;
  }
  return { mirror, files };
}
