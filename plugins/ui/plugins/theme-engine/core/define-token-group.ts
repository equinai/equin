import { tokenVarName } from "@plugins/ui/plugins/theme-engine/plugins/token-var-name/core";
import { parseColor } from "./color";
export interface TokenGroupField {
  /**
   * The token's value when no theme says otherwise — in light mode, and in dark
   * mode unless `darkDefault` is set.
   *
   * `"initial"` means UNSET: the var is painted as the CSS-wide `initial`
   * keyword, i.e. the guaranteed-invalid value, so every `var(--x, fallback)`
   * reading it takes its fallback — the consumer's own default applies. Use it
   * for an opt-in token whose absence must change nothing (a content inset a
   * theme may set, a narrow-stage width), never as a stand-in value.
   */
  default: string;
  /**
   * The token's dark-mode value when no theme says otherwise. Set it on every
   * token whose dark value differs (a palette's background, its text): a theme
   * that never mentions this group paints these defaults in BOTH modes, so a
   * missing `darkDefault` would paint the light colour on a dark page.
   */
  darkDefault?: string;
  /**
   * The contrast this token, a colour drawn ON a surface (text, a chart's
   * mark), must keep against every surface of the theme its role is drawn on
   * (the tokens declaring `surface`, in any group), in every scheme. `text`
   * is 4.5:1, `mark` 3:1 (WCAG 2's text and non-text floors); `SURFACE_FLOORS`
   * says which role each kind of surface holds, and at what ratio.
   *
   * Applied where the theme resolves (`applyContrastFloors`): a value the
   * theme did NOT set for that scheme — the schema default, or a `var()` of a
   * token the theme did set (`primaryText: var(--primary)`, a button fill) —
   * is moved in lightness, hue kept, by the least amount that reads; a value
   * the theme set itself is kept as written and reported when it misses.
   * With a floor, `darkDefault` may be left out: the dark value is then the
   * default floored against the dark surfaces.
   */
  contrastFloor?: ContrastFloor;
  /**
   * This token is a fill other colours are drawn on, so every `contrastFloor`
   * is measured against it. Declared here, on the surface, never listed by the
   * colours drawn on it: a new surface is measured the day it is declared.
   *
   * - `panel`: anything is drawn on it, charts included (the page, a card).
   * - `well`: words rest on it, never a chart (a code chip's fill, the
   *   sidebar).
   * - `highlight`: a row's hovered or selected fill, under words that read on
   *   the surface below when the row is neither: they keep 3:1 there.
   *
   * Not for a fill with its own ink (`primary` and `primaryForeground`).
   */
  surface?: SurfaceUse;
  /**
   * The token's least value on a touch device (input-mode's `touch`: a
   * finger, or Touch mode on), in both modes. Every theme's value is raised to
   * it — the selected theme, an app's, a sub-theme, a fixed theme — so a
   * preset or a saved theme cannot opt a phone out of finger-sized targets,
   * and a theme already larger keeps its own size (the website's 72px header
   * is not shrunk to a pane header's 44px). Painted as `max(<theme value>,
   * <touchMin>)`; a theme value that is a CSS-wide keyword (`initial`: unset)
   * paints `touchMin` alone. A token without one keeps its theme value on
   * touch. For the sizes a finger needs (control and row heights), never a
   * look: write an absolute length, or a `var()` of another token (resolved
   * where it is painted, so it reads that token's touch value).
   */
  touchMin?: string;
  label?: string;
  /**
   * The closed set of values the token may take — an enumerated token (a role
   * picker's rung, a show/hide policy). Declare it `as const` (or pass a
   * `readonly` tuple constant): the group's `fragment` then types the token as
   * that union, so a theme naming a value outside it is a tsc error, and the
   * customizer edits it with a select. The `default` should be one of them
   * (or `"initial"`).
   */
  values?: readonly string[];
}

export type TokenGroupSchema = Record<string, TokenGroupField>;

/** WCAG 2's floors: 4.5:1 for text, 3:1 for a mark or line (non-text). */
export const CONTRAST_FLOOR_RATIO = { text: 4.5, mark: 3 } as const;

/** How a surface token is used (`TokenGroupField.surface`). */
export type SurfaceUse = "panel" | "well" | "highlight";

/**
 * The ratio a colour of each role keeps on each kind of surface; a role a kind
 * leaves out is not measured there. Two trade-offs: text on a highlight keeps
 * 3:1, selected rows included, rather than darkening every link for it; and a
 * series colour is not held to a highlight, though a small chart can sit in a
 * hovered row (the spend bar), since that squeezes a ramp's steps together.
 */
export const SURFACE_FLOORS: Record<
  SurfaceUse,
  Partial<Record<ContrastFloor["role"], number>>
> = {
  panel: CONTRAST_FLOOR_RATIO,
  well: { text: CONTRAST_FLOOR_RATIO.text },
  highlight: { text: CONTRAST_FLOOR_RATIO.mark },
};

export interface ContrastFloor {
  role: keyof typeof CONTRAST_FLOOR_RATIO;
  /**
   * A translucent layer between the colour and every surface (a pressed
   * button's accent tint, `--pressed-marked`): each surface is read with this layer
   * composited on it, so a tint that darkens or lightens the ground counts.
   * Never floored itself (asserted, like a surface).
   */
  over?: `--${string}`;
}

// A default written as a literal colour (not a `var()` of another token, which
// is already per scheme). `color-mix(…)` is left to the runtime check, which
// tells a mix of tokens from a mix of literals.
type LiteralColor =
  | `#${string}`
  | `oklch(${string}`
  | `oklab(${string}`
  | `rgb${string}`
  | `hsl${string}`
  | `lab(${string}`
  | `lch(${string}`;

/**
 * A field whose default is a literal colour must say what it is in dark: a
 * `darkDefault`, or a `contrastFloor` to derive it. Otherwise the light colour
 * would be painted on the dark surface too, silently.
 */
type DarkValueDeclared<T extends TokenGroupSchema> = {
  [K in keyof T]: T[K] extends { default: LiteralColor }
    ? T[K] extends { darkDefault: string } | { contrastFloor: ContrastFloor }
      ? unknown
      : {
          darkDefault: "a literal colour declares its dark value (darkDefault), or a contrastFloor to derive it";
        }
    : unknown;
};

/**
 * The value type of one token: the declared `values` union for an enumerated
 * token, any CSS string otherwise.
 */
export type TokenValueOf<F> = F extends { values: readonly (infer V)[] }
  ? V
  : string;

/**
 * Some of a group's tokens, each mapped to its CSS value — an enumerated
 * token (`values`) to one of its declared values.
 */
export type TokenValues<T extends TokenGroupSchema = TokenGroupSchema> =
  Partial<{ [K in keyof T]: TokenValueOf<T[K]> }>;

/**
 * What one theme says about one token group: a sparse set of token values per
 * color mode. A token the fragment leaves out falls through to whatever the
 * theme's `extends` parent (and ultimately the group's schema default) says.
 */
export interface TokenGroupFragment<
  T extends TokenGroupSchema = TokenGroupSchema,
> {
  groupId: string;
  light: TokenValues<T>;
  dark: TokenValues<T>;
  /**
   * Editor-only state a section needs to edit the fragment again (the shadow
   * editor's slider params). Never read by the resolver.
   */
  meta?: Record<string, unknown>;
}

// `V` exactly, with any key the group does not declare turned into `never` — so
// a misspelled token is a tsc error even when the values arrive through
// `both(...)`, where an object literal's own excess-property check no longer
// applies.
type OnlyTokensOf<V, T extends TokenGroupSchema> = V & {
  [K in Exclude<keyof V, keyof T>]: never;
};

export interface TokenGroupDescriptor<
  T extends TokenGroupSchema = TokenGroupSchema,
> {
  id: string;
  schema: T;
  vars: { [K in keyof T]: string };
  /**
   * Build this group's fragment of a theme. Typed against the group's schema:
   * a token name the group does not declare does not compile.
   */
  fragment<L extends TokenValues<T>, D extends TokenValues<T>>(values: {
    light: OnlyTokensOf<L, T>;
    dark: OnlyTokensOf<D, T>;
    meta?: Record<string, unknown>;
  }): TokenGroupFragment<T>;
}

/**
 * A token group as data: what resolving and painting a theme reads (its id, the
 * schema defaults and the CSS variable per token), without the typed
 * `fragment` builder authors use. Every `TokenGroupDescriptor` is one; the
 * server, which receives the groups as generated data, holds only this.
 */
export type TokenGroupSpec<T extends TokenGroupSchema = TokenGroupSchema> =
  Pick<TokenGroupDescriptor<T>, "id" | "schema" | "vars">;

// `S` in kebab case, as `tokenVarName` spells it: each capital → `-` + lower.
type KebabCase<
  S extends string,
  Acc extends string = "",
> = S extends `${infer H}${infer T}`
  ? KebabCase<T, `${Acc}${H extends Lowercase<H> ? H : `-${Lowercase<H>}`}`>
  : Acc;

/** The CSS custom property a schema key paints, as a type (`tokenVarName`'s). */
export type TokenVarName<K extends string> = `--${KebabCase<K>}`;

/**
 * The union of every CSS var a token group declares, derived from its schema
 * keys — so a typed reference to "one of this group's tokens" (an option's
 * colour) is a tsc error on a name the group does not declare.
 */
export type TokenVarOf<G extends { schema: TokenGroupSchema }> = TokenVarName<
  keyof G["schema"] & string
>;

// Every group `defineTokenGroup` has defined in this realm, by id — what a code
// theme's fragment names. A fragment is built by its group's `fragment()`, so a
// theme module that evaluated has evaluated its groups' definitions too: the
// lookup cannot miss for a code theme, whether or not the group's registering
// plugin (its `ThemeEngine.TokenGroup` contribution) loaded. Read only through
// `paintedTokenGroups`.
const definedGroups = new Map<string, TokenGroupSpec>();

/** The group `defineTokenGroup` defined under `id` in this realm, if any. */
export function definedTokenGroup(id: string): TokenGroupSpec | undefined {
  return definedGroups.get(id);
}

// A literal colour that shows (`transparent` is the same nothing in both schemes).
function isOpaqueOrTintedLiteral(value: string): boolean {
  const color = parseColor(value);
  return color !== undefined && color.a > 0;
}

export function defineTokenGroup<const T extends TokenGroupSchema>(
  id: string,
  schema: T & DarkValueDeclared<T>,
): TokenGroupDescriptor<T> {
  const vars = {} as Record<string, string>;
  for (const [key, field] of Object.entries(schema)) {
    vars[key] = tokenVarName(key);
    // Compensates for: the type above reads a literal's spelling; a colour it
    // does not recognise (a named colour, a mix of literals) is caught here.
    if (
      field.darkDefault === undefined &&
      field.contrastFloor === undefined &&
      isOpaqueOrTintedLiteral(field.default)
    ) {
      throw new Error(
        `defineTokenGroup("${id}"): token "${key}" is the literal colour ${field.default} in both schemes — declare its dark value (darkDefault), or a contrastFloor to derive it`,
      );
    }
  }
  const descriptor: TokenGroupDescriptor<T> = {
    id,
    schema,
    vars: vars as { [K in keyof T]: string },
    fragment: ({ light, dark, meta }) =>
      meta === undefined
        ? { groupId: id, light, dark }
        : { groupId: id, light, dark, meta },
  };
  // Re-evaluating a module (HMR, a test re-importing) defines its group again:
  // the latest definition is the live one.
  definedGroups.set(id, descriptor);
  return descriptor;
}

/** The same token values in both color modes — for a group that has no dark variant. */
export function both<V>(values: V): { light: V; dark: V } {
  return { light: values, dark: values };
}

/**
 * Does any token in `group` match the customizer's search box?
 *
 * The theme customizer's sections filter themselves by the pane-wide `search`
 * string, and every one of them filters on the SAME thing — a token's label or
 * its CSS variable name. Hoisting that predicate here gives each section one
 * expression to hand `useAvailable`, so a non-matching section disappears
 * instead of leaving a titled card the user opens onto an empty token list.
 *
 * `extraTerms` covers a section that is findable by more than its tokens — the
 * shadow editor answers to "blur" and "opacity", which are parameters of its
 * editor rather than tokens of its group.
 *
 * An empty query matches everything: no search ⇒ no filtering.
 */
export function tokenGroupMatchesSearch(
  group: TokenGroupDescriptor,
  search: string,
  extraTerms: readonly string[] = [],
): boolean {
  const q = search.trim().toLowerCase();
  if (!q) return true;
  if (extraTerms.some((term) => term.toLowerCase().includes(q))) return true;
  return Object.keys(group.schema).some((key) => {
    const label = group.schema[key]?.label ?? key;
    const cssVar = group.vars[key] ?? "";
    return label.toLowerCase().includes(q) || cssVar.toLowerCase().includes(q);
  });
}

/**
 * A token group, as contributed to `ThemeEngine.TokenGroup`: the CSS variables
 * it declares and their schema defaults. Its VALUES come from the theme a
 * scope selects (`useResolvedTheme`), never from a per-group setting. In core
 * so the server, which reads the list's facts from the list catalog to paint
 * the first frame, names the same type.
 */
export interface TokenGroupContribution {
  id: string;
  label: string;
  descriptor: TokenGroupDescriptor;
}
