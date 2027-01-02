import {
  defineTokenGroup,
  type TokenValues,
} from "@plugins/ui/plugins/theme-engine/core";
import { ringLayerOf } from "@plugins/primitives/plugins/css/plugins/ui-kit/core";

const group = defineTokenGroup("shadow", {
  "shadow-2xs": {
    default: "0 1px 3px 0px oklch(0 0 0 / 0.05)",
    label: "Shadow 2XS",
  },
  "shadow-xs": {
    default: "0 1px 3px 0px oklch(0 0 0 / 0.05)",
    label: "Shadow XS",
  },
  "shadow-sm": {
    default:
      "0 1px 3px 0px oklch(0 0 0 / 0.10), 0 1px 2px -1px oklch(0 0 0 / 0.10)",
    label: "Shadow SM",
  },
  shadow: {
    default:
      "0 1px 3px 0px oklch(0 0 0 / 0.10), 0 1px 2px -1px oklch(0 0 0 / 0.10)",
    label: "Shadow",
  },
  "shadow-md": {
    default:
      "0 1px 3px 0px oklch(0 0 0 / 0.10), 0 2px 4px -1px oklch(0 0 0 / 0.10)",
    label: "Shadow MD",
  },
  "shadow-lg": {
    default:
      "0 1px 3px 0px oklch(0 0 0 / 0.10), 0 4px 6px -1px oklch(0 0 0 / 0.10)",
    label: "Shadow LG",
  },
  "shadow-xl": {
    default:
      "0 1px 3px 0px oklch(0 0 0 / 0.10), 0 8px 10px -1px oklch(0 0 0 / 0.10)",
    label: "Shadow XL",
  },
  "shadow-2xl": {
    default: "0 1px 3px 0px oklch(0 0 0 / 0.25)",
    label: "Shadow 2XL",
  },
  // A floating panel's shadow (`Surface level="overlay"`). Default = the `md`
  // step it always wore on light. On dark, a 10% black shadow does not show:
  // a theme whose popover is its canvas tone (shadcn's convention) drew menus
  // indistinguishable from the page and from each other. The dark default is
  // a soft halo on every side and a deep drop below; the panel's edge is the
  // overlay level's own border (`popoverBorder`, a firmer hairline on dark),
  // inside the box — never a ring layer here (`INSIDE_LINE` below).
  "shadow-popover": {
    default: "var(--shadow-md)",
    darkDefault:
      "0 0 16px 0px oklch(0 0 0 / 0.3), 0 12px 32px -8px oklch(0 0 0 / 0.55)",
    label: "Shadow popover",
  },
  // Floating chrome's shadow (`Surface level="float"`: a toolbar card or dock
  // over content). Default = the popover's, so the two float alike unless a
  // theme sets them apart. On dark, the drop alone, without the popover's
  // halo: floating chrome sits over content, not over another menu.
  "shadow-float": {
    default: "var(--shadow-popover)",
    darkDefault:
      "0 10px 30px -8px oklch(0 0 0 / 0.6), 0 2px 6px 0px oklch(0 0 0 / 0.35)",
    label: "Shadow float",
  },
  // A record's cover (the DataView gallery card), at rest and under the
  // pointer (`shadow-cover` / `hover:shadow-cover-hover`). Defaults = the `sm`
  // and `xl` tiers: a cover sits on the page and lifts when hovered. A DROP
  // only — the cover's hairline is the data-view group's `coverRing` /
  // `coverRingHover`, drawn inside the frame (`INSIDE_LINE` below).
  "shadow-cover": { default: "var(--shadow-sm)", label: "Shadow cover" },
  "shadow-cover-hover": {
    default: "var(--shadow-xl)",
    label: "Shadow cover hover",
  },
  // The round primary action (`icon-button`'s `PrimaryActionLook`: a card's
  // Play, a player's transport Play). Default = the cover's: the button sits
  // on a cover and casts the shadow it does. A flat disc sets
  // `0 0 #0000` (no shadow, still a shadow list).
  "shadow-primary-action": {
    default: "var(--shadow-cover)",
    label: "Shadow primary action",
  },
  // The same disc while it plays (`media/play-button`): default the resting
  // shadow. Sonata's casts a light of the accent instead.
  "shadow-primary-action-playing": {
    default: "var(--shadow-primary-action)",
    label: "Shadow primary action, playing",
  },
  // A track segmented control's picked segment (`shadow-segment-on`), under
  // its `segmentOnRing`. Default none (a transparent zero shadow, so it
  // composes in a shadow list): the pick sits flush in the track; a theme
  // lifts it off.
  "shadow-segment-on": {
    default: "0 0 #0000",
    label: "Shadow picked segment",
  },
  // A slider's knob (`css/slider`), under its halo. Default none (a
  // transparent zero shadow, so it composes in a shadow list): a knob on a
  // plain track sits flat; one floated over a picture (the media player's
  // volume) lifts off it.
  "shadow-slider-knob": {
    default: "0 0 #0000",
    label: "Shadow slider knob",
  },
});

/**
 * The shadows that may hold no ring layer, each with the token that draws the
 * line a ring layer here would be standing in for, inside the box. A cover
 * sits in flow — under a sticky group header, inside a strip's scroller — and
 * lifts on hover, so a line painted outside its box is cut (the Prototypes
 * gallery's hover ring, 2026-12-04). A floating panel is portaled, but it
 * still lands flush against the window or the box it fills (the image
 * viewer's top bar, a bottom sheet, a companion panel), where the window cuts
 * a line outside it (report-1797622451-7hspnp): its edge is its surface
 * level's border.
 */
const INSIDE_LINE = {
  "shadow-cover": "the data-view group's coverRing token",
  "shadow-cover-hover": "the data-view group's coverRingHover token",
  "shadow-popover":
    "the overlay level's border (the color-palette group's popoverBorder token)",
  "shadow-float":
    "the float level's border (the material group's floatBorder token)",
} as const;

/** The ring layer `token`'s value holds, refused with where its line goes. */
function assertNoRing(token: keyof typeof INSIDE_LINE, value: string): void {
  const ring = ringLayerOf(value);
  if (ring === undefined) return;
  // No flaw: a shadow token is a CSS string, so the type cannot tell a drop
  // from a ring; the line's own token is the API.
  throw new Error(
    `shadow token "${token}" holds a ring layer ("${ring}"): a zero-blur ` +
      `spread shadow is a line painted outside the box, cut by whatever the ` +
      `box lands flush against (a sticky header, a scroller, the window). ` +
      `Draw the line with ${INSIDE_LINE[token]} instead, inside the box, and ` +
      `keep only the drop here.`,
  );
}

function assertDrops(values: TokenValues<typeof group.schema>): void {
  for (const token of Object.keys(INSIDE_LINE) as Array<
    keyof typeof INSIDE_LINE
  >) {
    const value = values[token];
    if (value !== undefined) assertNoRing(token, value);
  }
}

// The group's own defaults are held to the same rule as a theme's values.
for (const token of Object.keys(INSIDE_LINE) as Array<
  keyof typeof INSIDE_LINE
>) {
  const entry: { default: string; darkDefault?: string } = group.schema[token];
  assertNoRing(token, entry.default);
  if (entry.darkDefault !== undefined) assertNoRing(token, entry.darkDefault);
}

/**
 * The shadow token group. Its `fragment` refuses a ring layer in a cover or a
 * floating panel's shadow (`assertDrops`) — at module evaluation, so a code
 * theme that writes one fails where it is defined.
 */
export const shadowGroup: typeof group = {
  ...group,
  fragment: (values) => {
    assertDrops(values.light);
    assertDrops(values.dark);
    return group.fragment(values);
  },
};

export type ShadowTokenValues = {
  [K in keyof typeof shadowGroup.schema]: string;
};
