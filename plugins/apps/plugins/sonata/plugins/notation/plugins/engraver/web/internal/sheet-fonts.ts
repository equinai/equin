import {
  MUSIC_FONT_FILE,
  WORDS_FONT_FILES,
} from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/music-font/web";
import type { FontUrls } from "./protocol";

/** The files the worker measures with, as URLs it can fetch from anywhere. */
export function engravingFontUrls(): FontUrls {
  const absolute = (src: string) => new URL(src, document.baseURI).href;
  return {
    music: absolute(MUSIC_FONT_FILE.src),
    text: WORDS_FONT_FILES.map((f) => absolute(f.src)),
  };
}
