import {
  termsOf,
  type Explanation,
} from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/sign-glossary/core";

/** What printed words mean, `null` when none of them is known. */
export function explainWords(text: string): Explanation | null {
  const terms = termsOf(text);
  return terms.length === 0 ? null : { kind: "terms", terms };
}

/** An em's share a letter of the words font takes, on average. */
const LETTER = { italic: 0.5, bold: 0.6 };

/** About how wide `text` is, in px. */
export const textWidth = (
  text: string,
  size: number,
  style: keyof typeof LETTER,
): number => text.length * LETTER[style] * size;

/** `text` over as few lines as its words allow, `most` letters at most in each. */
export function wrap(text: string, most: number): string[] {
  const lines: string[] = [];
  for (const word of text.split(" ")) {
    const last = lines.at(-1);
    if (last !== undefined && last.length + 1 + word.length <= most)
      lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}
