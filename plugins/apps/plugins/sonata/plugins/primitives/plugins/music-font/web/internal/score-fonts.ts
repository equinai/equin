import edwinBoldItalic from "./fonts/Edwin-BdIta.otf";
import edwinBold from "./fonts/Edwin-Bold.otf";
import edwinItalic from "./fonts/Edwin-Italic.otf";
import edwinRoman from "./fonts/Edwin-Roman.otf";
import leland from "./fonts/leland.otf";
import lelandText from "./fonts/LelandText.otf";

/** The CSS family of the music signs, each a SMuFL character: an em is a staff's height. */
export const MUSIC_FONT = "Leland Music";
/** The CSS family of the words in a score. */
export const WORDS_FONT = "Edwin";

const WORDS = [
  { font: edwinRoman, weight: "normal", style: "normal" },
  { font: edwinItalic, weight: "normal", style: "italic" },
  { font: edwinBold, weight: "bold", style: "normal" },
  { font: edwinBoldItalic, weight: "bold", style: "italic" },
] as const;

/** Leland's file, and Edwin's in each of its styles. */
export const MUSIC_FONT_FILE = leland;
export const WORDS_FONT_FILES = WORDS.map((w) => w.font);

let declared = false;

/**
 * Declare the fonts, once: {@link WORDS_FONT}, {@link MUSIC_FONT}, and "Leland",
 * the text cut of the music signs, which an engraved sheet names for a sign
 * inside a text (a metronome mark's note, a chord symbol's accidental). A font
 * is fetched when something is first drawn in it. MuseScore BVBA, OFL
 * (`fonts/OFL.txt`).
 */
export function declareScoreFonts(): void {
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
  for (const { font, weight, style } of WORDS)
    face(WORDS_FONT, font, { weight, style });
  face("Leland", lelandText, {});
  face(MUSIC_FONT, leland, {});
}
