import { lazyComponent } from "@plugins/primitives/plugins/lazy-component/web";
import type { WorldAtlasProps } from "./world-atlas-impl";

/** Lazy: the shapes of the world are over a megabyte, wanted by few screens. */
export const WorldAtlas = lazyComponent<WorldAtlasProps>(() =>
  import("./world-atlas-impl").then((m) => ({ default: m.WorldAtlas })),
);
