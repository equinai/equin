import type { VerovioOptions } from "verovio";
import { enableLogToBuffer, VerovioToolkit } from "verovio/esm";
import createVerovioModule from "verovio/wasm";
import type { Sheet, SheetContent, SheetSystem } from "../../core";
import { cleanMei } from "./clean-mei";
import lelandMetadata from "./fonts/leland-metadata.json";
import { idOf, readContent } from "./read-mei";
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

export class Engraver {
  private score: ScoreIndex | null = null;
  private sheets = 0;

  private constructor(
    private readonly toolkit: Toolkit,
    private readonly name: string,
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
    return new Engraver(toolkit, name);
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
    this.load(writeXml(mei), "the prepared score");
    this.score = index;
  }

  /**
   * Break the open score into systems `width` sheet units wide. Yields between
   * its steps; the last value is the sheet.
   */
  *engrave(width: number): Generator<void, Sheet> {
    const { toolkit, score } = this;
    if (score === null) throw new Error("[engraver] no score is open");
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
      systems.push(...readPage(svg, score, glyphs));
      yield;
    }
    return { content: score.content, glyphs: glyphs.markup(), systems, width };
  }

  /** What the open score prints. */
  get content(): SheetContent {
    if (this.score === null) throw new Error("[engraver] no score is open");
    return this.score.content;
  }
}
