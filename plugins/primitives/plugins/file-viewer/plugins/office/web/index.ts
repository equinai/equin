import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { FileViewer } from "@plugins/primitives/plugins/file-viewer/web";
import { SlidesView } from "./components/slides-view";
import { supportsSlides } from "./internal/supports";

export default {
  description:
    "Slides preview for presentations (.pptx, .ppsx, .potx, .pptm, .ppt, .pps, .odp) in any file system, and for a part declared as one (a mail attachment): the deck is converted to PDF on this computer by LibreOffice, run confined, and shown in the browser's PDF viewer; a deck converted once opens at once the next time. Until LibreOffice is installed the tab says what it costs (≈300 MB download) with Install and Download; nothing leaves the computer.",
  contributions: [
    FileViewer.Renderer({
      id: "slides",
      label: "Slides",
      supports: ({ file }) => supportsSlides(file),
      component: SlidesView,
    }),
  ],
} satisfies PluginDefinition;
