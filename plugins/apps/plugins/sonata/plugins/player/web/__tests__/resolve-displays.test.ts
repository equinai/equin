import { describe, expect, it } from "vitest";
import type { SongDocumentValue } from "@plugins/apps/plugins/sonata/plugins/document/web";
import type { DisplayOffer } from "../slots";
import { resolveDisplays } from "../view";

type Displays = Parameters<typeof resolveDisplays>[0];

/** Two lenses for any song, and one that needs the song to be printed. */
const displays = [
  { id: "songsheet" },
  { id: "roll", default: true },
  {
    id: "sheet",
    offeredFor: ({ notation }: SongDocumentValue): DisplayOffer =>
      notation.kind === "printed"
        ? "yes"
        : notation.kind === "none"
          ? "no"
          : "unknown",
  },
] as unknown as Displays;

const song = (kind: SongDocumentValue["notation"]["kind"]) =>
  ({ notation: { kind } }) as unknown as SongDocumentValue;

const resolve = (
  picked: string | null,
  kind: SongDocumentValue["notation"]["kind"],
) => {
  const r = resolveDisplays(displays, picked, song(kind));
  return { shown: r.displayId, listed: r.displays.map((d) => d.id) };
};

describe("the lens a pick shows", () => {
  it("is the default one without a pick, or with one nobody contributes", () => {
    expect(resolve(null, "printed").shown).toBe("roll");
    expect(resolve("gone", "printed").shown).toBe("roll");
  });

  it("is the picked one for a song it can show, and lists it", () => {
    expect(resolve("sheet", "printed")).toEqual({
      shown: "sheet",
      listed: ["songsheet", "roll", "sheet"],
    });
  });

  it("is the default one for a song the picked one cannot show, without its button", () => {
    expect(resolve("sheet", "none")).toEqual({
      shown: "roll",
      listed: ["songsheet", "roll"],
    });
  });

  it("stands while the song loads, and no button appears before it is known", () => {
    expect(resolve("sheet", "loading")).toEqual({
      shown: "sheet",
      listed: ["songsheet", "roll", "sheet"],
    });
    expect(resolve(null, "loading")).toEqual({
      shown: "roll",
      listed: ["songsheet", "roll"],
    });
  });

  it("stands while another song is still the loaded one", () => {
    expect(resolveDisplays(displays, "sheet", null).displayId).toBe("sheet");
    expect(resolveDisplays(displays, null, null).displayId).toBe("roll");
  });
});
