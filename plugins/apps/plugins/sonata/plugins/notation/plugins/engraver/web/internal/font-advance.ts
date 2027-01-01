/** How wide a font sets each character, per unit of font size. */
export interface FontAdvance {
  readonly bold: boolean;
  readonly italic: boolean;
  /** By code point; 0 for a character the font lacks. */
  of(codePoint: number): number;
}

/**
 * Read the widths off an OpenType file (`cmap` format 4, `hmtx`): the worker
 * has no canvas to measure words with. Kerning is left out.
 */
export function readAdvances(file: Uint8Array): FontAdvance {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const u16 = (at: number) => view.getUint16(at);
  const tables = new Map<string, number>();
  for (let i = 0; i < u16(4); i++) {
    const at = 12 + i * 16;
    tables.set(
      String.fromCharCode(...file.subarray(at, at + 4)),
      view.getUint32(at + 8),
    );
  }
  const table = (name: string): number => {
    const at = tables.get(name);
    if (at === undefined)
      throw new Error(`[engraver] a font without a "${name}" table`);
    return at;
  };
  const head = table("head");
  const em = u16(head + 18);
  const style = u16(head + 44);
  const widths = u16(table("hhea") + 34);
  const hmtx = table("hmtx");
  const advance = (glyph: number) =>
    u16(hmtx + Math.min(glyph, widths - 1) * 4) / em;

  const cmap = table("cmap");
  let map: number | null = null;
  for (let i = 0; i < u16(cmap + 2); i++) {
    const at = cmap + view.getUint32(cmap + 4 + i * 8 + 4);
    if (u16(at) === 4) map = at;
  }
  if (map === null)
    throw new Error("[engraver] a font without a character map it can read");
  const segments = u16(map + 6) / 2;
  const ends = map + 14;
  const starts = ends + segments * 2 + 2;
  const deltas = starts + segments * 2;
  const offsets = deltas + segments * 2;
  const glyphOf = (c: number): number => {
    for (let s = 0; s < segments; s++) {
      if (c > u16(ends + s * 2)) continue;
      const start = u16(starts + s * 2);
      if (c < start) return 0;
      const delta = u16(deltas + s * 2);
      const offset = u16(offsets + s * 2);
      if (offset === 0) return (c + delta) & 0xffff;
      const glyph = u16(offsets + s * 2 + offset + (c - start) * 2);
      return glyph === 0 ? 0 : (glyph + delta) & 0xffff;
    }
    return 0;
  };
  return {
    bold: (style & 1) !== 0,
    italic: (style & 2) !== 0,
    of: (c) => {
      const glyph = glyphOf(c);
      return glyph === 0 ? 0 : advance(glyph);
    },
  };
}
