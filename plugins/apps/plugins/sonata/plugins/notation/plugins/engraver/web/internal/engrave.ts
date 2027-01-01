import type { VerovioOptions } from "verovio";
import { enableLogToBuffer, VerovioToolkit } from "verovio/esm";
import createVerovioModule from "verovio/wasm";
import type { Sheet, SheetContent, SheetSystem } from "../../core";
import { cleanMei } from "./clean-mei";
import lelandMetadata from "./fonts/leland-metadata.json";
import { readAdvances } from "./font-advance";
import { hideStaves } from "./hide-staves";
import { idOf, readContent } from "./read-mei";
import type { MarkFonts } from "./read-marks";
import { GlyphSheet, readPage, type ScoreIndex } from "./read-svg";
import { prepareXml } from "./prepare-xml";
import { descendants, parseXml, writeXml } from "./xml";

// Verovio, driven to a typed sheet. Pure of any host: the web worker and the
// tests run the same code. Every step blocks its thread (La Campanella: about
// a second in all), so the callers hand the thread back between steps.

/** The font files Verovio measures and draws with. */
export interface EngravingFonts {
  /** Leland: every music glyph. */
  music: Uint8Array;
  /** Edwin: words, in each of its styles. */
  text: readonly Uint8Array[];
}

const OPTIONS: VerovioOptions = {
  font: "Leland",
  fontText: "Edwin",
  // The page declares the font itself (`fonts.ts`).
  smuflTextFont: "none",
  header: "none",
  footer: "none",
  pageHeight: 60_000,
  adjustPageHeight: true,
  pageMarginLeft: 0,
  pageMarginRight: 0,
  pageMarginTop: 0,
  pageMarginBottom: 0,
  spacingStaff: 12,
  pedalStyle: "auto",
  minLastJustification: 0.6,
  breaksNoWidow: true,
  svgRemoveXlink: true,
  svgFormatRaw: true,
  // One element per printed note: a repeat is not written out.
  expandNever: true,
};

/** Verovio's page width is in tenths of a sheet unit, and bounded. */
const WIDTH_UNIT = 10;
const [MIN_WIDTH, MAX_WIDTH] = [100, 100_000];

type Toolkit = InstanceType<typeof VerovioToolkit>;

/** The open score: what it prints, and the MEI its sheets are drawn from. */
interface OpenScore {
  index: ScoreIndex;
  mei: string;
  /** The staves Verovio holds it without, `null` when it does not hold it. */
  hidden: string | null;
}

export class Engraver {
  private score: OpenScore | null = null;
  private sheets = 0;

  private constructor(
    private readonly toolkit: Toolkit,
    private readonly name: string,
    private readonly fonts: MarkFonts,
  ) {}

  /** Start Verovio. `name` tells its sheets' glyph ids from any other's. */
  static async start(fonts: EngravingFonts, name: string): Promise<Engraver> {
    const module = await createVerovioModule();
    enableLogToBuffer(true, module);
    const toolkit = new VerovioToolkit(module);
    const families = [
      toolkit.registerMusicFont(fonts.music, lelandMetadata),
      ...fonts.text.map((f) => toolkit.registerTextFont(f)),
    ];
    if (families.includes(""))
      throw new Error("[engraver] Verovio could not read a font");
    return new Engraver(toolkit, name, {
      music: readAdvances(fonts.music),
      text: fonts.text.map(readAdvances),
    });
  }

  private load(data: string, what: string): void {
    if (!this.toolkit.loadData(data))
      throw new Error(
        `[engraver] Verovio cannot read ${what}: ${this.toolkit.getLog().trim() || "no reason given"}`,
      );
  }

  /**
   * Read a MusicXML document, shifted by `transpose` semitones, and make it
   * the one {@link engrave} breaks into systems. Yields between its steps.
   */
  *open(xml: string, transpose: number): Generator<void, void> {
    this.score = null;
    const { toolkit } = this;
    toolkit.resetOptions();
    toolkit.setOptions({
      ...OPTIONS,
      breaks: "none",
      transpose: transpose === 0 ? "" : String(transpose),
    });
    const prepared = prepareXml(xml);
    this.load(prepared.xml, "this MusicXML");
    yield;
    const source = toolkit.getMEI();
    // The MEI is transposed already: what follows loads it as it stands.
    toolkit.setOptions({ transpose: "" });

    const mei = parseXml(source);
    const content = readContent(mei);
    // Verovio leaves out what it cannot place, and reports nothing.
    const printed = content.bars.reduce((sum, b) => sum + b.span, 0);
    if (printed !== prepared.measures)
      throw new Error(
        `[engraver] Verovio printed ${printed} of ${prepared.measures} bars`,
      );
    const index: ScoreIndex = {
      content,
      notes: new Map(content.notes.map((n) => [n.id, n])),
      bars: new Map(descendants(mei, "measure").map((m, i) => [idOf(m), i])),
      staves: new Map(
        descendants(mei, "staff").map((s) => [idOf(s), Number(s.attrs.n)]),
      ),
    };
    yield;
    cleanMei(mei);
    this.score = { index, mei: writeXml(mei), hidden: null };
  }

  /** Have Verovio hold the open score without the staves numbered `hidden`. */
  private show(score: OpenScore, hidden: readonly number[]): void {
    const key = [...hidden].sort((a, b) => a - b).join(" ");
    if (score.hidden === key) return;
    score.hidden = null;
    let source = score.mei;
    if (hidden.length > 0) {
      const mei = parseXml(source);
      hideStaves(mei, hidden);
      source = writeXml(mei);
    }
    this.toolkit.setOptions({ breaks: "none" });
    this.load(source, "the prepared score");
    score.hidden = key;
  }

  /**
   * Break the open score into systems `width` sheet units wide, the staves
   * numbered `hidden` left out. Yields between its steps; the last value is the
   * sheet.
   */
  *engrave(
    width: number,
    hidden: readonly number[] = [],
  ): Generator<void, Sheet> {
    const { toolkit, score } = this;
    if (score === null) throw new Error("[engraver] no score is open");
    this.show(score, hidden);
    yield;
    toolkit.setOptions({
      breaks: "auto",
      pageWidth: Math.min(
        MAX_WIDTH,
        Math.max(MIN_WIDTH, Math.round(width / WIDTH_UNIT)),
      ),
    });
    toolkit.redoLayout();
    yield;
    const glyphs = new GlyphSheet(`${this.name}-${++this.sheets}`);
    const systems: SheetSystem[] = [];
    for (let page = 1; page <= toolkit.getPageCount(); page++) {
      const svg = toolkit.renderToSVG(page);
      yield;
      systems.push(...readPage(svg, score.index, glyphs, this.fonts));
      yield;
    }
    return {
      content: score.index.content,
      glyphs: glyphs.markup(),
      systems,
      width,
    };
  }

  /** What the open score prints. */
  get content(): SheetContent {
    if (this.score === null) throw new Error("[engraver] no score is open");
    return this.score.index.content;
  }
}
