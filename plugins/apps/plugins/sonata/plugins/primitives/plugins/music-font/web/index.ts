import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";

export {
  declareScoreFonts,
  MUSIC_FONT,
  MUSIC_FONT_FILE,
  WORDS_FONT,
  WORDS_FONT_FILES,
} from "./internal/score-fonts";

export default {
  description:
    "The fonts of printed music, shared by the sheet and the piano roll: Leland (every music sign, by its SMuFL code) and Edwin (words). declareScoreFonts() makes them usable in CSS and SVG, as MUSIC_FONT and WORDS_FONT; the files' URLs are for a reader that measures with them itself (the engraver's worker).",
} satisfies PluginDefinition;
