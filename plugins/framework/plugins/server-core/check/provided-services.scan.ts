import type { FileFold } from "@plugins/plugin-meta/plugins/plugin-records/core";
import { providedServiceNames } from "@plugins/plugin-meta/plugins/parse-utils/core";

// host-services:provider-placement's per-file work as a fold kept along the
// directory tree: the bindings a `server/` or `machine/` barrel calls
// `.provide(` on are a function of its bytes alone, so a pass after an edit
// reads only the edited barrels, never all ~950 of them.

/** One barrel that calls `.provide(` on at least one binding. */
export interface BarrelProvides {
  /** The barrel's repo-relative path. */
  path: string;
  /** The bindings it calls `.provide(` on, sorted, never empty. */
  names: string[];
}

export const providedServicesFold: FileFold<null, BarrelProvides[]> = {
  url: import.meta.url,
  scan(src, path) {
    const names = providedServiceNames(src);
    return names.length === 0 ? [] : [{ path, names }];
  },
  combine: (parts) => parts.flat(),
};
