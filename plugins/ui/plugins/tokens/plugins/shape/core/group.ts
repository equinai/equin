import { defineTokenGroup } from "@plugins/ui/plugins/theme-engine/core";

export const shapeGroup = defineTokenGroup("shape", {
  radius: { default: "0.625rem", label: "Border radius" },
  spacing: { default: "0.25rem", label: "Base spacing" },
  // A raised card's corners (`Card`, `Surface level="raised"` via
  // `rounded-card`). Default = the `rounded-md` step it always wore.
  radiusCard: { default: "calc(var(--radius) * 0.8)", label: "Card radius" },
  // A Button's corners (`rounded-control`): the `md` / `lg` sizes and every
  // segment of a ButtonGroup. Default = the `rounded-lg` step, i.e. `--radius`
  // itself.
  radiusControl: { default: "var(--radius)", label: "Control radius" },
  // The `sm` / `xs` Button sizes' corners (`rounded-control-sm` /
  // `rounded-control-xs`). Defaults = the capped `rounded-md` step they always
  // wore, so a big `--radius` does not turn a small button into a pill. Their
  // own roles (not `radiusControl`) so a container that rounds every control
  // inside it — a pill capsule — reaches these sizes too.
  radiusControlSm: {
    default: "min(calc(var(--radius) * 0.8), 12px)",
    label: "Small control radius",
  },
  radiusControlXs: {
    default: "min(calc(var(--radius) * 0.8), 10px)",
    label: "Compact control radius",
  },
  // A transcript card's tool-name badge: its corners (default = the compact
  // chip's, the rung it sits on) and its hairline, drawn in its own text
  // colour. Width 0 = no border, as always.
  radiusToolBadge: {
    default: "var(--radius-chip-compact)",
    label: "Tool badge radius",
  },
  borderToolBadge: { default: "0px", label: "Tool badge border width" },
  // An inline `code` span: its corners (default the `rounded-md` step) and its
  // hairline (width 0 = none; colour = the palette's `codeBorder`).
  radiusCode: {
    default: "calc(var(--radius) * 0.8)",
    label: "Inline code radius",
  },
  borderCode: { default: "0px", label: "Inline code border width" },
  // A `frame` Button's hairline width (`hairline-frame`). Default = the 1px
  // every bordered Button wears; its colours are the palette's `frameBorder` /
  // `frameHoverBorder`.
  borderFrame: { default: "1px", label: "Frame control border width" },
  // The extra inline room a fully-rounded end needs over a rectangle's corner,
  // added on top of the control size's own padding (`controlPad*`) on every
  // side that is a pill end — both sides of a pill button or chip, the outer
  // side of a split pill's first and last segment. A shape property, not a
  // density one: at the same size a pill and a rectangle share one padding and
  // differ only by this. 0 = pills pad exactly like rectangles.
  // A floating panel's corners (`Surface level="overlay"`: every popover, menu
  // and dialog) and a control-panel row's. Defaults = the `rounded-lg` /
  // `rounded-md` steps they always wore.
  radiusPopover: { default: "var(--radius)", label: "Popover radius" },
  radiusPanelRow: {
    default: "calc(var(--radius) * 0.8)",
    label: "Panel row radius",
  },
  // A navigation row's corners — a row that takes you somewhere (a view in a
  // view list, a node of a tree: `rounded-nav-row`), never a record's row.
  // Default = the `rounded-md` step they always wore. A `border-radius`
  // shorthand, so a theme can draw them as pills hung from the start edge
  // (`0 1rem 1rem 0`: Mail's sidebar) while its records keep their corners.
  radiusNavRow: {
    default: "calc(var(--radius) * 0.8)",
    label: "Navigation row radius",
  },
  pillPadExtra: { default: "0rem", label: "Pill extra padding" },
  // The track segmented control (`SegmentedControl variant="track"`): the
  // track's corners (default the control's, `rounded-control`) and a
  // segment's (unset: its control size's own, `rounded-control-xs/-sm`). A
  // pill track sets both fully round.
  radiusSegmentTrack: {
    default: "var(--radius-control)",
    label: "Segmented track radius",
  },
  radiusSegment: { default: "initial", label: "Segment radius" },
  // A record's cover — the DataView gallery card (the cover IS the card) and
  // the list's leading thumbnail (`rounded-cover`). Default = the raised
  // card's corners, so a cover rounds like the card it replaced.
  radiusCover: { default: "var(--radius-card)", label: "Cover radius" },
  // Floating chrome's corners (`Surface level="float"`, `rounded-float`: a
  // toolbar capsule, a dock, an action chip over a cover). Default = the
  // popover's, so float and overlay round alike unless a theme sets them apart.
  radiusFloat: { default: "var(--radius-popover)", label: "Float radius" },
});

export type ShapeTokenValues = {
  [K in keyof typeof shapeGroup.schema]: string;
};
