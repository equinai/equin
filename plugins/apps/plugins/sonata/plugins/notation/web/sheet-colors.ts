// The sheet is print: these are the same whatever the theme
// (proto-1798804415-u92s0x).

/** What is drawn on the paper besides the notes' own track colours. */
export const SHEET_COLORS = {
  paper: "#fff",
  ink: "#0d0c0f",
  /** Words beside the music: a key's octave, a bar number. */
  dim: "#7b7780",
  /**
   * The one neutral of whatever a sharp or a flat touches: black keys, and the
   * key signature's lines, spaces and notes.
   */
  neutral: "#6f7c8f",
  /** What to play now. */
  now: "#ffb020",
  whiteKey: "#fff",
  whiteKeyEdge: "#bdb8b1",
  blackKey: "#26232b",
} as const;

/** `color` let down with `into`: `share` percent of it is left. */
export function mixed(color: string, share: number, into: string): string {
  return `color-mix(in srgb, ${color} ${share}%, ${into})`;
}
