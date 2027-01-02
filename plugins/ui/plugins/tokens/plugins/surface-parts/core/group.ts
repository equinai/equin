import { defineTokenGroup } from "@plugins/ui/plugins/theme-engine/core";

/**
 * The skin of the surface parts (`primitives/css/surface-parts`): what a
 * `Part.Pane` and a `Part.Card` take their distances, heights, radius and
 * fills from. A part states none of them and takes none as a prop, so an app
 * that wants another look sets these in its theme
 * (`surfacePartsGroup.fragment(…)`) and its structure stays every app's.
 *
 * **Every default is what real screens drew before the parts reached them**:
 * the pane values are the `lg` body wrapper Tasks' panes wrote by hand,
 * the card values are `section-card`'s. A theme that leaves the group out
 * changes nothing.
 */
export const surfacePartsGroup = defineTokenGroup("surface-parts", {
  // ── Pane ───────────────────────────────────────────────────────────────
  // The body's text edge. Default the pane edge, where the header's title
  // stands.
  partPanePadX: {
    default: "var(--document-pad-x)",
    label: "Pane body inset X",
  },
  partPanePadTop: { default: "var(--space-lg)", label: "Pane body inset top" },
  partPanePadBottom: {
    default: "var(--space-lg)",
    label: "Pane body inset bottom",
  },
  // Between the blocks of a pane's body.
  partPaneGap: { default: "var(--space-md)", label: "Pane body gap" },
  partPaneBarMinH: { default: "2.25rem", label: "Pane bar min height" },
  partPaneBarPadY: { default: "var(--space-xs)", label: "Pane bar padding Y" },
  // ── Page (a pane with `layout="page"`) ─────────────────────────────────
  // One centred column: the pane says only that it is a page, these say how.
  // Defaults: 24px on every side, as the account, Backup and agent panes
  // wrote by hand, under the widest cap a page pane had (Deploy's 1180px).
  // The column's box, its side inset included.
  partPageMaxW: { default: "73.75rem", label: "Page column max width" },
  partPagePadX: { default: "var(--space-xl)", label: "Page inset X" },
  partPagePadTop: { default: "var(--space-xl)", label: "Page inset top" },
  partPagePadBottom: {
    default: "var(--space-xl)",
    label: "Page inset bottom",
  },
  // ── Popover (a panel with `skin="popover"`, drawn by the popover host) ──
  // The popover's text edge and its block padding: one distance on every
  // side. Default the popover inset every padded popover drew (`popoverPad`
  // of the density group), so a theme that set that one keeps its popovers.
  partPopoverPad: { default: "var(--popover-pad)", label: "Popover inset" },
  // Above and under the content of a popover's header and footer strip.
  partPopoverBarPadY: {
    default: "var(--space-sm)",
    label: "Popover bar padding Y",
  },
  // ── Card ───────────────────────────────────────────────────────────────
  // The card's text edge: its head, its bars and its body all stand on it.
  partCardPadX: { default: "var(--space-lg)", label: "Card inset X" },
  partCardHeadPadY: {
    default: "var(--space-sm)",
    label: "Card head padding Y",
  },
  // A title-only head is as tall as one holding an `sm` control.
  partCardHeadMinH: {
    default: "calc(var(--control-height-sm) + 2 * var(--space-sm))",
    label: "Card head min height",
  },
  // The hairline under the head, over an open body (0: none).
  partCardHeadRule: { default: "0px", label: "Card head rule" },
  partCardBodyPadTop: { default: "0px", label: "Card body inset top" },
  partCardBodyPadBottom: {
    default: "var(--space-lg)",
    label: "Card body inset bottom",
  },
  // Between the blocks of a card's body.
  partCardGap: { default: "var(--space-sm)", label: "Card body gap" },
  partCardBarMinH: { default: "2.25rem", label: "Card bar min height" },
  partCardBarPadY: { default: "var(--space-xs)", label: "Card bar padding Y" },
  partCardRadius: { default: "var(--radius)", label: "Card radius" },
  partCardFill: {
    default: "var(--card)",
    surface: "panel",
    label: "Card fill",
  },
  // A card inside a card.
  partCardWellFill: {
    default: "var(--muted)",
    surface: "well",
    label: "Card well fill",
  },
  // A washed card (`Part.Card wash`): one fill colour per tone, a tint of
  // the tone's colour over the card fill. A colour, never an image: a sticky
  // band inside the card masks with it.
  partCardWashLive: {
    default: "color-mix(in oklab, var(--info) 10%, var(--part-card-fill))",
    label: "Card wash: live",
  },
  partCardWashAttention: {
    default: "color-mix(in oklab, var(--warning) 10%, var(--part-card-fill))",
    label: "Card wash: attention",
  },
  partCardWashSuccess: {
    default: "color-mix(in oklab, var(--success) 10%, var(--part-card-fill))",
    label: "Card wash: success",
  },
  partCardWashFailed: {
    default:
      "color-mix(in oklab, var(--destructive) 10%, var(--part-card-fill))",
    label: "Card wash: failed",
  },
  partCardWashNeutral: { default: "var(--muted)", label: "Card wash: neutral" },
  partCardWashFaint: {
    default: "color-mix(in oklab, var(--muted) 50%, var(--part-card-fill))",
    label: "Card wash: faint",
  },
  partCardWashAccent: {
    default: "color-mix(in oklab, var(--primary) 10%, var(--part-card-fill))",
    label: "Card wash: accent",
  },
  // Laid over every washed card's colour: `none`, or a gradient of
  // translucent stops (`linear-gradient(160deg, rgb(255 255 255 / 0.3),
  // transparent)`) that turns each tone into a gradient of its own colour
  // (lighter or darker, never another hue: it is one image for every tone). A
  // sticky band inside still masks with the flat tone colour.
  partCardWashImage: { default: "none", label: "Card wash overlay" },
  partCardBorder: { default: "var(--border)", label: "Card border" },
  partCardBorderWidth: { default: "1px", label: "Card border width" },
  partCardShadow: { default: "var(--shadow-sm)", label: "Card shadow" },
  // A card that is one control (`Part.Card activation`), under the pointer:
  // its border, and how far it rises. Default the clickable `Card`'s border,
  // and no rise. The rise is a length with its unit (`0px`, never `0`): it is
  // read in a `calc()`.
  partCardHoverBorder: {
    default: "color-mix(in oklab, var(--primary) 60%, transparent)",
    label: "Card border (hover)",
  },
  partCardHoverLift: { default: "0px", label: "Card hover lift" },
  // ── Compact card (`Part.Card inset="compact"`) ─────────────────────────
  // A denser card beside full ones (a grid of small station tiles under a
  // roomy hero card): the same parts at tighter distances, still the
  // theme's. A theme matching a mock's tile inset sets these; the default
  // card's tokens above are untouched by them.
  partCardCompactPadX: {
    default: "var(--space-sm)",
    label: "Compact card inset X",
  },
  partCardCompactHeadPadY: {
    default: "var(--space-xs)",
    label: "Compact card head padding Y",
  },
  partCardCompactHeadMinH: {
    default: "calc(var(--control-height-sm) + 2 * var(--space-xs))",
    label: "Compact card head min height",
  },
  partCardCompactBodyPadTop: {
    default: "0px",
    label: "Compact card body inset top",
  },
  partCardCompactBodyPadBottom: {
    default: "var(--space-sm)",
    label: "Compact card body inset bottom",
  },
  partCardCompactGap: {
    default: "var(--space-xs)",
    label: "Compact card body gap",
  },
  // Its corners. Default the card's: a theme whose small tiles are rounder
  // or squarer than its panels sets this one.
  partCardCompactRadius: {
    default: "var(--part-card-radius)",
    label: "Compact card radius",
  },
  // ── Roomy card (`Part.Card inset="roomy"`) ─────────────────────────────
  // The card a screen leads with (a hero over the panels and tiles under
  // it): the same parts at wider distances, still the theme's. Every default
  // is the default card's own token, so a roomy card draws exactly like a
  // default one until a theme sets these.
  partCardRoomyPadX: {
    default: "var(--part-card-pad-x)",
    label: "Roomy card inset X",
  },
  partCardRoomyHeadPadY: {
    default: "var(--part-card-head-pad-y)",
    label: "Roomy card head padding Y",
  },
  partCardRoomyHeadMinH: {
    default: "var(--part-card-head-min-h)",
    label: "Roomy card head min height",
  },
  partCardRoomyBodyPadTop: {
    default: "var(--part-card-body-pad-top)",
    label: "Roomy card body inset top",
  },
  partCardRoomyBodyPadBottom: {
    default: "var(--part-card-body-pad-bottom)",
    label: "Roomy card body inset bottom",
  },
  partCardRoomyGap: {
    default: "var(--part-card-gap)",
    label: "Roomy card body gap",
  },
  partCardRoomyRadius: {
    default: "var(--part-card-radius)",
    label: "Roomy card radius",
  },
});
