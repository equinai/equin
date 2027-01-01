import { FOLD_COLLATION, foldCase } from "./case-fold";
import { compareScalars, isAsciiBlank, type FilterScalar } from "./scalars";

// Reading order — text sorted as people read it, defined ONCE as a KEY whose
// code-point order is that order. The steps (the constants below are the data
// both halves run):
//
//   1. decompose (NFD): `É` is `E` + a mark. Not NFKD, though it would read a
//      bold `𝗩` as `V`: each Unicode version adds compatibility mappings, so
//      Postgres and a JS engine differ on the newest characters (U+A7F1 does);
//   2. drop the combining diacritical marks (U+0300–U+036F) and the
//      characters nobody sees (a soft hyphen, zero-width ones);
//   3. lowercase under the fold collation;
//   4. spell the letters Unicode does not decompose (`œ` → `oe`, `ø` → `o`);
//   5. curly and angle quotes are straight ones, dashes a hyphen, no-break
//      spaces spaces, and the other signs of `READING_SIGNS` one that sorts
//      before the digits: `"Weird Al"`, `«Été»` and `† Brut` come first, then
//      `2Pac`, then the letters.
//
// So `apple` < `École` < `Œdipe` < `Zebra`: case and accents do not split a
// letter's words, and `Œ` sorts at `oe`, not after `z`. An ICU collation (the
// browser's `localeCompare`) puts them there too; it differs in the signs'
// order among themselves, in the ASCII ones past the digits (`_x`, `[x]` sort
// between digits and letters here) and in scripts other than Latin (code point).
//
// Why a key, not a collation (`COLLATE "und-x-icu"`): every live order is cut
// and compared by code point — the keyset seek, a `$key` part, a cut operand,
// the in-memory merges (`network/live`'s `key-order`, `compareScalars`). A
// collation changes the SQL ORDER BY only; a key is ordered by code point
// everywhere, so the database, the server's JS and the browser cannot
// disagree about where a row lies. ICU's order would also need an in-memory
// twin, and Postgres's libicu and the JS engine's ICU are different versions.
//
// - **SQL**: `server`'s `readingKeySql`, ASCII text by `lower` alone. The key
//   is computed per row: a sort by it cannot use a plain index on the column.
//   ASCII signs are left where they are for that reason: a `translate` over
//   every title took the key of 12.5k task titles from ~13 ms to over 50.
// - **Memory**: `readingKey` — the same steps; `foldCase` is Postgres's own
//   `lower()` table, and Unicode never changes the decomposition of an
//   assigned character (its stability policy). The two can differ only on a
//   character newer than one engine's Unicode version, in a combining
//   sequence of another script (a Unicode 17 mark beside a Hebrew one). Signs are listed by code point,
//   never by a class (`[[:punct:]]`, `\p{L}`) whose members follow each
//   engine's Unicode version.
// - **Checked over every code point and against strings with combining
//   sequences** by the parity suite (`server/internal/parity.test.ts`).
//
// Equal keys (`Apple`, `apple`) are ordered by the row's id, as any tie.

/**
 * What reading order drops after decomposition: Combining Diacritical Marks,
 * and the characters nobody sees (a soft hyphen, zero-width ones).
 */
export const READING_DROPPED_MARKS =
  "\\u0300-\\u036f\\u00ad\\u200b-\\u200f\\u2060";

/**
 * What a character reads as, once lowercase: letters with no decomposition,
 * the common quotes, dashes and no-break spaces. SQL replaces them one by one
 * (over 12.5k task titles, 20 ms the whole sort; one `translate`, 28).
 */
export const READING_RESPELLED: readonly (readonly [
  from: string,
  to: string,
])[] = [
  ["œ", "oe"],
  ["æ", "ae"],
  ["ß", "ss"],
  ["ø", "o"],
  ["đ", "d"],
  ["ł", "l"],
  ["ð", "d"],
  ["ħ", "h"],
  ["ı", "i"],
  ["\u2018", "'"],
  ["\u2019", "'"],
  ["\u201c", '"'],
  ["\u201d", '"'],
  ["\u00ab", '"'],
  ["\u00bb", '"'],
  ["\u2010", "-"],
  ["\u2011", "-"],
  ["\u2013", "-"],
  ["\u2014", "-"],
  ["\u00a0", " "],
  ["\u202f", " "],
];

/**
 * Every other sign, as the ranges of a regex class both engines read alike:
 * Latin-1's, General Punctuation, currency, arrows to miscellaneous symbols,
 * CJK brackets, variation selectors. Each reads as `/`.
 */
export const READING_SIGNS =
  "\\u00a1-\\u00a9\\u00ac-\\u00b1\\u00b4\\u00b6-\\u00b8\\u00bf\\u00d7\\u00f7" +
  "\\u2000-\\u206f\\u20a0-\\u20cf\\u2190-\\u2bff" +
  "\\u3000-\\u3004\\u3008-\\u3020\\ufe00-\\ufe0f";
/** The same past U+FFFF (emoji), in hexadecimal: each engine escapes these its own way. */
export const READING_ASTRAL_SIGNS = ["1f000", "1faff"] as const;

const DROPPED = new RegExp(`[${READING_DROPPED_MARKS}]`, "g");
const ASCII_ONLY = /^[\x00-\x7f]*$/;
const SIGNS = new RegExp(
  `[${READING_SIGNS}\\u{${READING_ASTRAL_SIGNS[0]}}-\\u{${READING_ASTRAL_SIGNS[1]}}]`,
  "gu",
);
const RESPELLED = new Map(READING_RESPELLED);
const RESPELL = new RegExp(`[${[...RESPELLED.keys()].join("")}]`, "g");

/** The reading-order key of `s`: what `readingKeySql` answers for the same text. */
export function readingKey(s: string): string {
  if (ASCII_ONLY.test(s)) return s.toLowerCase();
  return foldCase(s.normalize("NFD").replace(DROPPED, ""))
    .replace(RESPELL, (c) => RESPELLED.get(c)!)
    .replace(SIGNS, "/");
}

/** The collation the key lowercases under (stated in its SQL). */
export const READING_FOLD_COLLATION = FOLD_COLLATION;

/** How a text sort key orders: by code point (the default), or as people read it. */
export type TextOrder = "code-point" | "reading";

const isEmptyValue = (v: FilterScalar | null): boolean =>
  v === null || (typeof v === "string" && isAsciiBlank(v));

/**
 * Two grouped values in the order people read them: the empty ones (NULL,
 * blank text) last whichever the direction, text by `readingKey` then by code
 * point, a number or a boolean as it compares. The in-memory twin of the SQL
 * half's `groupValueKeySql` order (`server`).
 */
export function compareGroupValues(
  a: FilterScalar | null,
  b: FilterScalar | null,
  direction: "asc" | "desc",
): number {
  const [emptyA, emptyB] = [isEmptyValue(a), isEmptyValue(b)];
  if (emptyA !== emptyB) return emptyA ? 1 : -1;
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  const byKey =
    typeof a === "string" && typeof b === "string" && !emptyA
      ? compareScalars(readingKey(a), readingKey(b))
      : 0;
  const c = byKey !== 0 ? byKey : compareScalars(a, b);
  return direction === "desc" ? -c : c;
}

/** One group of a live grouping query, as far as its order reads it. */
export interface OrderedGroup {
  value: FilterScalar | null;
  count: number;
  /** Its total, on every group of a query that asked for one. */
  sum?: number;
}

/**
 * Two groups in a live grouping query's `order`: by a number of their own,
 * equal ones by value ascending, or by value (`compareGroupValues`). The
 * in-memory twin of `groupOrderSql` (`server`).
 */
export function compareGroups(
  a: OrderedGroup,
  b: OrderedGroup,
  [measure, direction]: readonly ["count" | "sum" | "value", "asc" | "desc"],
): number {
  if (measure === "value")
    return compareGroupValues(a.value, b.value, direction);
  const [x, y] = [a[measure], b[measure]];
  if (x === undefined || y === undefined) {
    throw new Error(
      `[live] groups ordered by ${measure} were read without it.`,
    );
  }
  return (
    (x - y) * (direction === "desc" ? -1 : 1) ||
    compareGroupValues(a.value, b.value, "asc")
  );
}
