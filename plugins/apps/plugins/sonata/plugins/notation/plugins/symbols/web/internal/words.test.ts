import { expect, test } from "bun:test";
import { termsOf } from "./words";

const read = (text: string) => termsOf(text).map((t) => t.printed);

test("an abbreviation is given in full, a word in another language is not", () => {
  expect(termsOf("cresc.")).toMatchObject([
    { printed: "cresc.", full: "crescendo" },
  ]);
  expect(termsOf("m.g.")).toMatchObject([{ full: "main gauche" }]);
  expect(termsOf("Ped.")).toMatchObject([{ full: "pedale" }]);
  expect(termsOf("doux.")).toMatchObject([{ full: null }]);
  expect(termsOf("expressivo")).toMatchObject([{ full: null }]);
});

test("words that go together are read together, whatever their case and accents", () => {
  expect(read("con pedale")).toEqual(["con pedale"]);
  expect(read("PIU MOSSO")).toEqual(["PIU MOSSO"]);
  expect(read("D.S. al Coda")).toEqual(["D.S. al Coda"]);
  expect(read("Lent et douloureux")).toEqual(["Lent", "douloureux"]);
  expect(read("ma sempre ben marcato il tema")).toEqual([
    "sempre",
    "ben marcato il tema",
  ]);
  expect(read("dim.molto")).toEqual(["dim.", "molto"]);
  expect(read("morendo jusqu’à la fin")).toEqual(["morendo", "jusqu’à la fin"]);
});

test("a word that is not known says nothing, nor does what follows it", () => {
  for (const text of [
    "two voices",
    "across the staves",
    "zart",
    "",
    "no rit.",
    "without pedal",
    "never rush, no cresc.",
    "Pas trop lent",
    "non staccato",
    "senza rit.",
  ])
    expect(read(text)).toEqual([]);
  expect(read("dolce, zart")).toEqual(["dolce"]);
});

test("an abbreviation that is another word needs its full stop", () => {
  expect(read("string.")).toEqual(["string."]);
  expect(read("String Quartet")).toEqual([]);
  expect(read("Ten bars")).toEqual([]);
});
