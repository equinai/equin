import type { FileRendererProps } from "@plugins/primitives/plugins/file-viewer/web";
import { lazyComponent } from "@plugins/primitives/plugins/lazy-component/web";

/** The Slides tab, loaded on first mount, never in the plugin-boot wave. */
export const SlidesView = lazyComponent<FileRendererProps>(() =>
  import("./slides-view-impl").then((m) => ({ default: m.SlidesViewImpl })),
);
