import { defineDep } from "@plugins/infra/plugins/deps/deps";
import { download } from "@plugins/infra/plugins/deps/plugins/download/deps";
import { githubDownloadsService } from "@plugins/infra/plugins/deps/plugins/download/core";

/**
 * olafjanssen/sitelen-sitelen-renderer (MIT), the wasm of its wasm-bindgen
 * build as the repository publishes it (examples/sitelen-sitelen-renderer,
 * v0.3.0), at one commit. Not on npm, and 3.8 MB: downloaded on first use,
 * never committed. Only the wasm: its JS glue is not loaded — the machine
 * half binds the wasm's few exports itself (`machine/internal/sitelen-wasm.ts`),
 * since a backend never loads code by a computed path.
 */
const AT =
  "https://raw.githubusercontent.com/olafjanssen/sitelen-sitelen-renderer/6638ebb6a840ab21218aee9d5a3b90efc13d789a/examples/sitelen-sitelen-renderer";

/** The wasm module. */
export const SITELEN_WASM_FILE = "sitelen_wasm_bg.wasm";

export const sitelenSitelenRendererDep = defineDep({
  id: "sitelen-sitelen-renderer",
  owner: "apps/flashcards/toki-pona",
  description:
    "sitelen sitelen renderer (wasm): draws a Toki Pona card's sitelen sitelen picture when the card is written",
  sizeHint: "≈4 MB",
  source: download({
    service: githubDownloadsService,
    files: [
      {
        name: SITELEN_WASM_FILE,
        url: `${AT}/${SITELEN_WASM_FILE}`,
        sha256:
          "6f812f7483ad4759483b781f8a9c0f0d360c088e8e8dc4dfb666adf9e5fb6074",
      },
    ],
  }),
  updates: {
    none: "pinned at one commit of a hobby project with no releases: moved by hand",
  },
});
