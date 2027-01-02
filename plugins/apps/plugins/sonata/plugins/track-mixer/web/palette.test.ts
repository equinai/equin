import { expect, test } from "bun:test";
import { SONATA_LOOK_STYLES } from "@plugins/apps/plugins/sonata/plugins/look/core";
import { accidentalColor, secondVoiceColor } from "./palette";

test("the two default hands have the four shades chosen for each", () => {
  const four = (base: string) => {
    const second = secondVoiceColor(base);
    return [accidentalColor(base), second, accidentalColor(second)];
  };
  expect(four("#a2e55b")).toEqual(["#7fbd3e", "#4fcfa4", "#339c79"]);
  expect(four("#87AACF")).toEqual(["#6489b1", "#5f7cf0", "#4259c0"]);
});

/** How far two colours are, in rgb. */
const apart = (a: string, b: string) => {
  const rgb = (c: string) =>
    [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  const [p, q] = [rgb(a), rgb(b)];
  return Math.hypot(...p.map((v, i) => v - q[i]!));
};

test("any other colour has partners that are told apart, grey included", () => {
  const picked = [...SONATA_LOOK_STYLES.immersive.tracks, "#808080", "#ffffff"];
  for (const base of picked) {
    const second = secondVoiceColor(base);
    const shades = [
      base,
      accidentalColor(base),
      second,
      accidentalColor(second),
    ];
    shades.forEach((a, i) =>
      shades
        .slice(i + 1)
        .forEach((b) => expect(apart(a, b)).toBeGreaterThan(40)),
    );
  }
});

test("a colour that is not a hex one is left as it is", () => {
  expect(secondVoiceColor("var(--primary)")).toBe("var(--primary)");
});
