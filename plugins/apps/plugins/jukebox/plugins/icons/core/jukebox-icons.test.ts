import { describe, expect, test } from "bun:test";
import type { SymbolName } from "@plugins/ui/plugins/icons/core";
import { jukeboxIcons } from "./jukebox-icons";

// Importing the family defines it: defineIconFamily has already checked every
// body (shape elements only).
describe("jukeboxIcons", () => {
  const glyphNames = Object.keys(jukeboxIcons.glyphs);
  const mapped = new Set<string>(Object.values(jukeboxIcons.symbols));

  test("is a fallback family over Lucide", () => {
    expect(jukeboxIcons.id).toBe("jukebox");
    expect(jukeboxIcons.coverage).toBe("fallback");
    expect(jukeboxIcons.fallback).toBe("lucide");
  });

  test("every symbols value is a glyph, and every glyph is reached", () => {
    expect([...mapped].sort()).toEqual([...glyphNames].sort());
  });

  test("draws every icon the app writes", () => {
    const written: SymbolName[] = [
      "add",
      "add-link",
      "all-inclusive",
      "auto-awesome",
      "casino",
      "check",
      "close",
      "content-copy",
      "devices",
      "expand-less",
      "expand-more",
      "explore",
      "format-list-bulleted",
      "graphic-eq",
      "history",
      "home",
      "hourglass-bottom",
      "inbox",
      "info",
      "insights",
      "library-music",
      "link-off",
      "music-note",
      "north-east",
      "open-in-new",
      "pause",
      "person",
      "play-arrow",
      "playlist-add",
      "playlist-play",
      "queue-music",
      "refresh",
      "replay",
      "schedule",
      "sell",
      "shuffle",
      "skip-next",
      "skip-previous",
      "travel-explore",
      "trending-up",
      "update",
    ];
    const missing = written.filter((name) => !jukeboxIcons.symbols[name]);
    expect(missing).toEqual([]);
  });
});
