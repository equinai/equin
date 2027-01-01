import type { FileFold } from "@plugins/plugin-meta/plugins/plugin-records/core";
import { isTestCodePath } from "@plugins/framework/plugins/plugin-id/core";
import { findImports } from "@plugins/plugin-meta/plugins/parse-utils/core";
import { loadsAtRuntime } from "../core/portability-facts";

// boundaries:machine-portable-declaration's per-file work as a fold kept along
// the directory tree: what a machine/ module declares is a function of its
// bytes, so a pass after an edit reads only the edited ones. Whether a
// declarer's closure needs the computer is the verdict's question.

// A module under a plugin's machine/ half, at any nesting depth.
const MACHINE_MODULE_RE =
  /^plugins\/[^/]+(?:\/plugins\/[^/]+)*\/machine\/.+\.tsx?$/;

/** Whether `path` is a non-test module of a plugin's machine/ half. */
export function isMachineModule(path: string): boolean {
  return MACHINE_MODULE_RE.test(path) && !isTestCodePath(path.split("/"));
}

/**
 * The declarations that run on every host once their barrel is portable: a
 * table's retention (its nightly sweep, or the cascade-bounded mark) and a
 * boot warm-up. Keyed by the barrel that exports them.
 */
const PORTABLE_DECLARATIONS: Record<string, readonly string[]> = {
  "@plugins/infra/plugins/retention/server": [
    "defineRetention",
    "markCascadeBounded",
  ],
  "@plugins/infra/plugins/warmup/server": ["defineWarmup"],
};

/**
 * The portable declarations `src` imports at runtime (by their exported
 * name, an `as` alias read through). A type-only binding erases, so it
 * declares nothing; an `export … from` re-export calls nothing, so it
 * declares nothing either. A namespace import (`* as warmup`) reaches every
 * name its barrel exports, so it counts as all of them.
 */
export function portableDeclarationsIn(src: string): string[] {
  const found = new Set<string>();
  for (const ref of findImports(src)) {
    const names = PORTABLE_DECLARATIONS[ref.specifier];
    if (names === undefined || ref.keyword === "export") continue;
    if (!loadsAtRuntime(ref)) continue;
    if (/^\s*\*\s+as\s/.test(ref.clause)) {
      for (const name of names) found.add(name);
      continue;
    }
    const named = /\{([^}]*)\}/.exec(ref.clause);
    if (named === null) continue;
    for (const binding of named[1]!.split(",")) {
      const b = binding.trim();
      if (b === "" || /^type\s/.test(b)) continue;
      const imported = b.split(/\s+as\s+/)[0]!.trim();
      if (names.includes(imported)) found.add(imported);
    }
  }
  return [...found].sort();
}

/** A machine/ module that declares something portable. */
export interface MachineDeclarer {
  module: string;
  declared: string[];
}

export const machineDeclarersFold: FileFold<null, MachineDeclarer[]> = {
  url: import.meta.url,
  scan(src, module) {
    const declared = portableDeclarationsIn(src);
    return declared.length === 0 ? [] : [{ module, declared }];
  },
  combine: (parts) => parts.flat(),
};
