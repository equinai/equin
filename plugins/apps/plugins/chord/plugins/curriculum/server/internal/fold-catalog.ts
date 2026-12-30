import {
  DEFAULT_LOOP_SHAPE,
  type TokenSetCount,
} from "@plugins/apps/plugins/chord/plugins/song-index/core";
import { defineSourceSet } from "@plugins/packages/plugins/source-digest/core";
import { buildCatalog, type Catalog } from "../../core/catalog";

// The stored catalog as a pure function of the index's token sets — in a small
// module of its own because its code (with everything it loads: the rules, the
// readings, the core barrels they come through) is part of the stamp of the
// stored row. Change a rule and the next boot builds the catalog again; no
// version to remember to bump.

/** The code the stored catalog was folded by. */
export const catalogFoldCode = defineSourceSet(
  "how the song index becomes the chord catalog (chord_catalog)",
);
catalogFoldCode.include(import.meta);

/** The windows the catalog counts. */
export const CATALOG_SHAPE = DEFAULT_LOOP_SHAPE;

export function foldCatalog(sets: readonly TokenSetCount[]): Catalog {
  return buildCatalog(sets);
}
