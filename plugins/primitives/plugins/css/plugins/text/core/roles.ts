/**
 * The closed typographic role ladder — the ONE list every other typography
 * surface derives from: the `type-scale` token group's role keys, the
 * `text-<role>` / `text-<role>-compact` utilities in ui-kit's app.css, and the
 * `<Text variant>` union. A theme sets roles; a component picks a role; nothing
 * mints a component-named type token.
 *
 * Each role has a `fontSize<Role>` + `lineHeight<Role>` token pair, both LENGTHS
 * (so `--font-scale` multiplies them). `weight` says where the role's weight
 * comes from:
 * - a shared weight name (`bold` … `normal`): frozen in the role's utility,
 *   read from the shared `--font-weight-<name>` token;
 * - `"token"`: the role owns `fontWeight<Role>` (+ `fontWeight<Role>Strong`
 *   when `strong`), and a weight-only `font-<role>` utility carries it, so a
 *   control that swaps its size class keeps its weight.
 *
 * - `filled` (control only): `fontWeight<Role>Filled` and a weight-only
 *   `font-<role>-filled` utility — the words on a FILLED control (`Button`'s
 *   default variant), default = the role's own weight, so a theme whose filled
 *   buttons read heavier than its outlined ones sets it.
 *
 * `tracking: "token"` gives the role a `letterSpacing<Role>` token (a literal
 * `em`, so it follows the size) that its utilities read; a role without it
 * leaves tracking to the cascade.
 *
 * `compact` is the rung the role steps down to at the `xs` control density:
 * another role's (or the sub-scale's) metrics with this role's weight/tracking,
 * or `"own"` — the role has its own `fontSize<Role>Compact` /
 * `lineHeight<Role>Compact` tokens (`tag`: a theme needs its count chips a
 * half-step below the 2xs sub-scale).
 */
export const TYPE_ROLES = {
  // The display rung's weight and tracking are tokens (defaults: bold,
  // -0.035em) so a theme can set a lighter or looser headline (a document
  // title) without re-weighting anything else.
  display: { weight: "token", tracking: "token", compact: "title" },
  // An app page's title: the one heading that names what the page shows (an
  // inbox, a list, a dashboard) — between the landing or masthead headline
  // (`display`) and a card's or section's `title`. Its own role so a theme
  // sizes page titles without resizing heroes or card titles. Weight is a
  // token (default: bold), as display's; its tracking too (-0.02em).
  headline: { weight: "token", tracking: "token", compact: "title" },
  // A card's or section's title, a section heading and a subheading: their
  // weights are tokens (default: semibold), so a theme whose section titles
  // are bold sets them without re-weighting every semibold run; title and
  // heading keep their tracking as tokens too (-0.01em, -0.005em).
  title: { weight: "token", tracking: "token", compact: "heading" },
  heading: { weight: "token", tracking: "token", compact: "subheading" },
  subheading: { weight: "token", compact: "body" },
  body: { weight: "normal", compact: "label" },
  label: { weight: "token", strong: true, compact: "caption" },
  // The heading of a group of rows in a list or sidebar (a quiet group header:
  // "Queue 14"). Its own role, not `label`, so a theme sizes its group heads
  // apart from the rows they head. Steps down to caption metrics at its weight.
  // Its weight is a token (default: semibold), so a theme sets quieter heads.
  group: { weight: "token", compact: "caption" },
  caption: { weight: "normal", compact: "2xs" },
  control: { weight: "token", strong: true, filled: true, compact: "caption" },
  tag: { weight: "token", strong: true, compact: "own" },
  code: { weight: "normal", family: "mono", compact: "2xs" },
} as const;

/** A typographic role — the closed set `<Text variant>` and the tokens are built on. */
export type TypeRole = keyof typeof TYPE_ROLES;

/** The roles with a strong step (`fontWeight<Role>Strong`, `font-<role>-strong`):
 *  what `<Text variant strong>` accepts. */
export type StrongRole = {
  [R in TypeRole]: (typeof TYPE_ROLES)[R] extends { strong: true } ? R : never;
}[TypeRole];

/** The roles whose tracking is a token (`letterSpacing<Role>`). */
export type TrackedRole = {
  [R in TypeRole]: (typeof TYPE_ROLES)[R] extends { tracking: "token" }
    ? R
    : never;
}[TypeRole];

/**
 * The sanctioned sub-scale below role granularity (`text-2xs` / `text-3xs`):
 * chip and badge internals, times. Tokens `font-size-<n>` / `line-height-<n>`.
 */
export const TYPE_SUBSCALE = ["2xs", "3xs"] as const;
export type TypeSubscale = (typeof TYPE_SUBSCALE)[number];

/**
 * `<Text>` variants that are NOT roles: treatments composed from a role's
 * utility (eyebrow = caption + small caps; count = compact control + tabular
 * figures). They own no tokens.
 */
export const TEXT_TREATMENTS = ["eyebrow", "count"] as const;
export type TextTreatment = (typeof TEXT_TREATMENTS)[number];

type RolesWithOwnCompact = {
  [R in TypeRole]: (typeof TYPE_ROLES)[R]["compact"] extends "own" ? R : never;
}[TypeRole];

/** Every scaled type var: a role's, an own compact rung's, or the sub-scale's. */
export type TypeVarName =
  | `${"font-size" | "line-height"}-${TypeRole | TypeSubscale}`
  | `${"font-size" | "line-height"}-${RolesWithOwnCompact}-compact`;

/**
 * A type-scale length var multiplied by the theme's `--font-scale` — the same
 * expression every role utility in app.css writes, for the rare TS consumer that
 * needs a role's raw metric (a block's bullet aligned to the body line height).
 * Reading `var(--line-height-body)` directly would skip the scale.
 */
export function typeVar(name: TypeVarName): string {
  return `calc(var(--${name}) * var(--font-scale))`;
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * The type-scale token keys the ladder implies, derived from `TYPE_ROLES`:
 * `fontSize<Role>` + `lineHeight<Role>` for every role, `fontWeight<Role>`
 * (+ `Strong`, + `Filled`) for a token-weight role, `letterSpacing<Role>` for
 * a tracked one, and the own compact rung's size pair.
 * The `type-scale` group asserts it declares every one of them.
 */
export function roleTokenKeys(): string[] {
  const keys: string[] = [];
  for (const [role, spec] of Object.entries(TYPE_ROLES)) {
    const r = capitalize(role);
    keys.push(`fontSize${r}`, `lineHeight${r}`);
    if (spec.weight === "token") {
      keys.push(`fontWeight${r}`);
      if ("strong" in spec && spec.strong) keys.push(`fontWeight${r}Strong`);
      if ("filled" in spec && spec.filled) keys.push(`fontWeight${r}Filled`);
    }
    if ("tracking" in spec && spec.tracking === "token") {
      keys.push(`letterSpacing${r}`);
    }
    if (spec.compact === "own") {
      keys.push(`fontSize${r}Compact`, `lineHeight${r}Compact`);
    }
  }
  return keys;
}

/**
 * A role PICKER's vocabulary — what a token whose VALUE names a type choice may
 * say (the per-part `<part>Role` / `<part>Emphasis` / `<part>Family` tokens a
 * component reads through `<Text pick>`). Still the closed ladder: a part picks
 * a rung, a shared weight and a family, never a size; `--font-scale` scales it.
 *
 * - `PICK_RUNGS` — every role, plus the 2xs / 3xs sub-scale.
 * - `PICK_EMPHASES` — `role` keeps the rung's own weight; `normal` … `bold` are
 *   the four shared weight tokens; `parent` takes the weight of the element
 *   the words sit in (a chip's `font-tag`, a header row's `font-medium`) — what
 *   a part whose weight is its container's today picks to stay identical.
 * - `PICK_FAMILIES` — `role` keeps the rung's own family (mono for `code`);
 *   `sans` / `serif` / `mono` force one (the font-family group's
 *   `fontSans` / `fontSerif` / `fontMono`).
 *
 * The type-scale check (rule 6b) holds every `…Role` / `…Emphasis` / `…Family`
 * token's declared `values` equal to these lists, and the role-pick
 * stylesheet's generator (`role-pick-css.ts`) reads the rungs from
 * `PICK_RUNGS` and the emphases / families through `Record`s over them, so
 * neither can drift.
 */
export const PICK_RUNGS = [
  ...(Object.keys(TYPE_ROLES) as TypeRole[]),
  ...TYPE_SUBSCALE,
] as const satisfies readonly (TypeRole | TypeSubscale)[];
export type PickRung = TypeRole | TypeSubscale;

export const PICK_EMPHASES = [
  "role",
  "normal",
  "medium",
  "semibold",
  "bold",
  "parent",
  "control",
] as const;
export type PickEmphasis = (typeof PICK_EMPHASES)[number];

export const PICK_FAMILIES = ["role", "sans", "serif", "mono"] as const;
export type PickFamily = (typeof PICK_FAMILIES)[number];

/**
 * Whether a pick steps down inside a compact (`xs`) region — the density→text
 * policy `<Text variant>` follows (`textStepFor`). `ambient` (a pick behaves
 * like the variant it replaced: its rung's `-compact` form in an `xs`
 * region); `base` (the rung the token names, whatever the region — a theme
 * whose picks are literal measurements). Read by a `…Step` token (type-scale
 * rule 6b holds its `values` to this list).
 */
export const PICK_STEPS = ["ambient", "base"] as const;
export type PickStep = (typeof PICK_STEPS)[number];

/**
 * One part's role pick, as the CSS custom properties its three tokens paint
 * (`"--card-title-role"`, …) plus the rung drawn where the role token is unset
 * (`initial`) or the browser lacks CSS `if()`. `<Text pick={part}>` reads it.
 */
export interface RolePart {
  role: `--${string}`;
  emphasis: `--${string}`;
  family: `--${string}`;
  /** The `…Step` token (`PICK_STEPS`); absent = `ambient` — a compact region
   *  steps the pick down, as `<Text variant>` does. */
  step?: `--${string}`;
  /** The part this one follows: each of its tokens left unset (`initial`)
   *  takes that part's token instead — a state's or a nesting's pick that
   *  follows its base part unless a theme sets it apart (the active view
   *  chip's weight over the chip's; a sub-group's label over the group
   *  label's). An axis it does not name, or absent: an unset token takes
   *  `fallback` / `role`. */
  follows?: Partial<Pick<RolePart, "role" | "emphasis" | "family">>;
  /** The rung an unset role draws; `none`: no rung — the words keep the
   *  type around them (a part drawn at several sites, each of its own size).
   *  Never spelled `inherit`: as a custom property's whole value that keyword
   *  would take an outer pick's rung. */
  fallback: PickRung | "none";
}
