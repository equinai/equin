import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { ConfigV2 } from "@plugins/config_v2/web";
import { DynamicFlags } from "@plugins/fields/plugins/dynamic-flags/plugins/config/web";
import { SonataPlayer } from "@plugins/apps/plugins/sonata/plugins/player/web";
import { sonataIcons } from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/icons/core";
import { Sonata } from "@plugins/apps/plugins/sonata/plugins/shell/web";
import { lazyComponent } from "@plugins/primitives/plugins/lazy-component/web";
import { notationConfig } from "../shared/config";
import { bandPicture, followPicture } from "./components/aid-pictures";
import { SheetBand } from "./components/sheet-band";
import {
  SheetAidsSwitch,
  SheetDisplaySection,
  useSheetShown,
} from "./components/sheet-display-section";
import { NOTATION_DISPLAY } from "./display-id";
import { SonataSheet } from "./slots";
import { useSheetAidOptions } from "./use-sheet-aids";

export type { SheetLayout } from "../shared/config";
export type { SheetMoment } from "./internal/moments";
export {
  PICTURE_HANDS,
  PictureNote,
  PictureStaff,
} from "./components/aid-pictures";
export { PaintedNotes } from "./components/painted-notes";
export type { NotePaint } from "./internal/note-paint";
export { mixed, SHEET_COLORS } from "./sheet-colors";
export { useLineMoment, useMomentSelector, type SheetLine } from "./sheet-line";
export {
  keyLightOf,
  useLineBright,
  useLineKeys,
  type KeyLight,
  type LineKeys,
  type SheetPointer,
  type SheetReading,
} from "./sheet-reading";
export {
  SonataSheet,
  type SheetAidContribution,
  type SheetAidGroup,
  type SheetLayerProps,
} from "./slots";

export default {
  description:
    "Sonata Display: the song's printed sheet music, engraved from its MusicXML (notation/engraver) — one long sheet or pages that turn, following playback through repeats and loops, a click seeks. Offered only for a song with printed notation. Owns the Sheet display section of the song panel and the SonataSheet.Aid slot, which learning aids plug into: a switch, a picture, and the layers they draw on each line (useLineMoment gives what is being played there). Its own aids: the band on the notes to play, and following.",
  contributions: [
    SonataPlayer.Display({
      match: NOTATION_DISPLAY,
      id: NOTATION_DISPLAY,
      label: "Notation",
      icon: sonataIcons.icon("notation"),
      capabilities: [],
      ground: "paper",
      offeredFor: ({ notation }) =>
        notation.kind === "printed"
          ? "yes"
          : notation.kind === "none"
            ? "no"
            : "unknown",
      component: lazyComponent(() =>
        import("./components/notation").then((m) => ({ default: m.Notation })),
      ),
    }),
    ConfigV2.WebRegister({ descriptor: notationConfig }),
    DynamicFlags.Options({
      field: notationConfig.fields.aids,
      useOptions: useSheetAidOptions,
    }),
    Sonata.ViewOption({
      id: "notation",
      displays: [NOTATION_DISPLAY],
      config: notationConfig,
      fields: ["layout", "noteSize"],
    }),
    Sonata.Section({
      id: "sheet-display",
      label: "Sheet display",
      icon: sonataIcons.icon("sheet"),
      area: "player",
      component: SheetDisplaySection,
      actions: SheetAidsSwitch,
      useAvailable: useSheetShown,
    }),
    SonataSheet.Aid({
      id: "band",
      label: "Band on the notes to play",
      group: "playing",
      picture: bandPicture,
      defaultOn: true,
      over: SheetBand,
      lightsNotes: true,
    }),
    SonataSheet.Aid({
      id: "follow",
      label: { scroll: "Scroll to the next line", pages: "Turn the page" },
      group: "playing",
      picture: followPicture,
      defaultOn: true,
      follows: true,
    }),
  ],
  slots: { ...SonataSheet },
} satisfies PluginDefinition;
