import { loadCollectedDir } from "@plugins/framework/plugins/tooling/plugins/collected-dir/core";
import { isDataDir, type DataDir } from "../../core/internal/data-dir";

/**
 * Every data dir this checkout's code declares: loads each owner's
 * `data-dirs/index.ts` (whose evaluation is the declaration) and returns them.
 * The registry alone holds only the declarations some running code happened
 * to import.
 *
 * `strict`: a module that fails to load throws, rather than reading as a
 * directory nothing declares — for a reader that ACTS on the set (quarantining
 * orphans, sweeping caches).
 */
export async function loadDeclaredDataDirs(opts: {
  strict: boolean;
}): Promise<DataDir[]> {
  // Read at the call, never at module load: a CLI process that regenerates the
  // registry loads this module first (`cli:codegen-manifests-not-frozen`).
  const { dataDirsEntries } = await import("../../core/data-dirs.generated");
  return loadCollectedDir<DataDir>(dataDirsEntries, {
    isItem: isDataDir,
    dedupeKey: (d) => `${d.spec.kind}/${d.spec.name}`,
    label: "data-dir",
    strict: opts.strict,
  });
}
