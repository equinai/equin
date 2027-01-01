import edwinBoldItalic from "./fonts/Edwin-BdIta.otf";
import edwinBold from "./fonts/Edwin-Bold.otf";
import edwinItalic from "./fonts/Edwin-Italic.otf";
import edwinRoman from "./fonts/Edwin-Roman.otf";
import leland from "./fonts/leland.otf";
import lelandText from "./fonts/LelandText.otf";
import type { FontUrls } from "./protocol";

const TEXT = [
  { font: edwinRoman, weight: "normal", style: "normal" },
  { font: edwinItalic, weight: "normal", style: "italic" },
  { font: edwinBold, weight: "bold", style: "normal" },
  { font: edwinBoldItalic, weight: "bold", style: "italic" },
] as const;

/** The files the worker measures with, as URLs it can fetch from anywhere. */
export function engravingFontUrls(): FontUrls {
  const absolute = (src: string) => new URL(src, document.baseURI).href;
  return {
    music: absolute(leland.src),
    text: TEXT.map((t) => absolute(t.font.src)),
  };
}

let declared = false;

/**
 * Declare the fonts a sheet's words are drawn in, once: Edwin, and "Leland"
 * for the music signs inside a text (a metronome mark's note, a chord symbol's
 * accidental) in its text cut. Every other music sign is a shape in
 * `Sheet.glyphs` and needs no font. MuseScore BVBA, OFL (`fonts/OFL.txt`).
 */
export function declareSheetFonts(): void {
  if (declared || typeof document === "undefined") return;
  declared = true;
  const face = (
    family: string,
    font: typeof leland,
    descriptors: FontFaceDescriptors,
  ) =>
    document.fonts.add(
      new FontFace(
        family,
        `url(${JSON.stringify(font.src)}) format("${font.format}")`,
        { display: "block", ...descriptors },
      ),
    );
  for (const { font, weight, style } of TEXT)
    face("Edwin", font, { weight, style });
  face("Leland", lelandText, {});
}
