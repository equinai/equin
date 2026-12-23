// Part metrics: the numbers behind "does the app match the mockup?", part by
// part. The pixel diff says WHERE the two frames differ; this says by how much
// and in which property — a card title 13.5px/600 in the mock and 11.5px/500
// in the app is one table row, not a red smear.
//
// A mapping file kept with the app (`<app>/e2e/<proto>.parts.json`) names, per
// app part, the mock's CSS selector for it. The mock stays unconstrained (no
// attributes, no conventions). The app side is named by the hook the real
// element already carries, one of:
// - `part`: a DataView / pane part (`data-part`, the closed `DATA_VIEW_PARTS`
//   of data-view core plus `pane.header` / `pane.title`; an unknown name
//   refuses the run);
// - `slot`: a shared primitive's `data-slot` (the ui-kit's menus, popovers,
//   dialogs, inputs; SegmentedControl, ToggleChip, Badge, Slider) — an open
//   set the primitives own, so a slot that matches nothing fails the run;
// - `app` alone: any selector (the app's own class, a role plus an accessible
//   name), given a `label`.
// An `app` selector beside a `part` / `slot` replaces its default selector
// (the active segment: `[data-slot="segmented-control-item"][aria-checked="true"]`).
//
// Both frames are measured in their own document, frame-relative: box, padding,
// gaps, type (size, weight, line-height, rendered family, tracking, case),
// radius, border, colours, shadow, opacity. Type and ink are read off the
// element that draws the entry's WORDS (a chip's label span, not the chip's
// box); the family is the font Chromium actually rendered those words in (CDP
// `CSS.getPlatformFontsForNode`), compared without a variable-font suffix.
// Colours are compared as ΔE (the harness's `deltaE`), composited over black
// and over white so an alpha difference counts too.
//
// Each part's drawn children are compared too (./children.ts): where each
// text run, icon, painted box sits in the part, the gap from the one before,
// its offset from the part's centre line, a run's own type and ink, an icon's
// size, glyph, style, fill and weight.
//
// And the run says what it did not measure: every element kind the mock
// draws visibly is listed, measured or not (`measureCoverage`), so "N of M
// values match" is always printed beside "N of M kinds measured".

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { REPO_ROOT } from "@plugins/infra/plugins/paths/plugins/repo-root/core";
import {
  errors as playwrightErrors,
  type CDPSession,
  type Frame,
  type Locator,
  type Page,
} from "playwright";
import { z } from "zod";
import { usage } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import { waitForNetworkIdle } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/plugins/page-ready/core";
import { pageLifecycleScript } from "@plugins/infra/plugins/mcp/plugins/browser/core";
import {
  cascadeArg,
  cascadeInPage,
  cascadesOf,
  type CascadeAsk,
} from "./cascade";
import { compareChildren, type ChildReading } from "./children";
import { positionParents, type Box, type Placed } from "./positions";
import { TREE_ELEMENTS_GLOBAL } from "./tree";
import type { SideMeasure } from "./compared";
import type {
  Callsite,
  TokenValue,
  TraceRead,
  TraceRequest,
} from "./open-items";
import {
  coverageInPage,
  installPageKit,
  MAX_CHILDREN_IN_PAGE,
  type CoverageInPage,
  type PageKit,
  type UnmappedPart,
} from "./page-kit";
import {
  compareValue,
  type MetricRow,
  type RawColor,
  type Tolerance,
  type ValueKind,
} from "./values";
import { DATA_VIEW_PARTS } from "@plugins/primitives/plugins/data-view/core";
import {
  appliesTo,
  DecisionEntrySchema,
  parseDecisions,
  type Decision,
} from "./decisions";
import {
  describeSource,
  loadTokenOwners,
  settingsReadBy,
  lookupsOf,
  sourceOf,
  themePicks,
  SIDES,
  type Cascade,
  type Side,
  type TokenOwner,
  type ValueSource,
} from "./value-source";
import type {
  OptionPicks,
  PrototypeOption,
} from "@plugins/apps/plugins/prototypes/plugins/files/core";

/** Every part name a mapping may use: DataView's closed set + the pane's two. */
export const KNOWN_PARTS: readonly string[] = [
  ...DATA_VIEW_PARTS,
  "pane.header",
  "pane.title",
];

// --- box-shadow normalisation ----------------------------------------------

/** Split on commas that are not inside parentheses. */
function splitTopLevel(css: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of css) {
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out.map((l) => l.trim()).filter((l) => l !== "");
}

/** The alpha of the colour inside one shadow layer (1 when it carries none). */
function layerAlpha(layer: string): number {
  if (/\btransparent\b/.test(layer)) return 0;
  const fn = /[a-z-]+\(([^()]*)\)/i.exec(layer);
  if (!fn) return 1;
  const body = fn[1] ?? "";
  const slash = /\/\s*([\d.e+-]+)(%?)/.exec(body);
  if (slash) return Number(slash[1]) / (slash[2] ? 100 : 1);
  if (/^(rgba|hsla)/i.test(fn[0])) {
    const parts = body.split(",");
    if (parts.length === 4) return Number(parts[3]);
  }
  return 1;
}

/**
 * A computed box-shadow without its invisible layers: Tailwind emits
 * `rgba(0, 0, 0, 0) 0px 0px 0px 0px` placeholders (ring / inset ring / shadow
 * vars) before the real shadow, which a mock never writes. Layers whose colour
 * has alpha 0 are dropped; nothing left reads `none`.
 */
export function normalizeBoxShadow(css: string): string {
  const kept = splitTopLevel(css.replace(/\s+/g, " ").trim()).filter(
    (l) => l !== "none" && layerAlpha(l) > 0,
  );
  return kept.length === 0 ? "none" : kept.join(", ");
}

// --- properties ------------------------------------------------------------

const PROP_KIND = {
  x: "px",
  y: "px",
  width: "px",
  height: "px",
  "padding-top": "px",
  "padding-right": "px",
  "padding-bottom": "px",
  "padding-left": "px",
  "row-gap": "px",
  "column-gap": "px",
  "font-size": "px",
  "font-weight": "weight",
  "line-height": "lineHeight",
  "font-family": "family",
  "letter-spacing": "px",
  "text-transform": "text",
  "border-radius": "px",
  "border-top-width": "px",
  "border-right-width": "px",
  "border-bottom-width": "px",
  "border-left-width": "px",
  "border-style": "text",
  "border-color": "color",
  color: "color",
  "background-color": "color",
  "box-shadow": "text",
  opacity: "opacity",
} as const satisfies Record<string, ValueKind>;

export type MetricProp = keyof typeof PROP_KIND;
const PROPS = Object.keys(PROP_KIND) as MetricProp[];

/** Shorthands a mapping entry's `props` may use for a family of properties. */
const PROP_GROUPS = {
  box: ["x", "y", "width", "height"],
  padding: ["padding-top", "padding-right", "padding-bottom", "padding-left"],
  gap: ["row-gap", "column-gap"],
  type: [
    "font-size",
    "font-weight",
    "line-height",
    "font-family",
    "letter-spacing",
    "text-transform",
  ],
  border: [
    "border-radius",
    "border-top-width",
    "border-right-width",
    "border-bottom-width",
    "border-left-width",
    "border-style",
    "border-color",
  ],
  /** Each side's width: a rule under a header is a bottom border. */
  "border-width": [
    "border-top-width",
    "border-right-width",
    "border-bottom-width",
    "border-left-width",
  ],
  paint: ["color", "background-color", "box-shadow", "opacity"],
} as const satisfies Record<string, readonly MetricProp[]>;

type PropGroup = keyof typeof PROP_GROUPS;
/** Not a property: the part's drawn children, compared one by one (./children.ts). */
const CHILDREN = "children";
const PROP_WORDS: [string, ...string[]] = [
  CHILDREN,
  ...PROPS,
  ...(Object.keys(PROP_GROUPS) as PropGroup[]),
];

function expandProps(words: readonly string[] | undefined): MetricProp[] {
  if (!words) return PROPS;
  const out = new Set<MetricProp>();
  for (const w of words) {
    if (w in PROP_GROUPS) {
      for (const p of PROP_GROUPS[w as PropGroup]) out.add(p);
    } else out.add(w as MetricProp);
  }
  return PROPS.filter((p) => out.has(p));
}

// --- the mapping file ------------------------------------------------------

const EntrySchema = z
  .object({
    /** The DataView (or pane) part this mock element is: `[data-part~="<part>"]`. */
    part: z
      .string()
      .refine((p) => KNOWN_PARTS.includes(p), {
        message: `not a known part (DATA_VIEW_PARTS in data-view core, or pane.header / pane.title)`,
      })
      .optional(),
    /** The shared primitive this mock element is: `[data-slot="<slot>"]`. */
    slot: z
      .string()
      .regex(/^[a-z][a-z0-9-]*$/, "a data-slot name (kebab-case)")
      .optional(),
    /** CSS selector in the mock's document. */
    mock: z.string().min(1),
    /**
     * CSS selector in the app's document. Alone (with a `label`) it names the
     * element; beside `part` / `slot` it replaces their default
     * `[data-part~="<part>"]` / `[data-slot="<slot>"]`.
     */
    app: z.string().min(1).optional(),
    /** Which match to measure, on both sides (default 0). */
    nth: z.number().int().min(0).optional(),
    /** Which app match to measure, when it differs from `nth`. */
    appNth: z.number().int().min(0).optional(),
    /** Only measured when the mock's picks are these (`{ "layout": "list" }`). */
    when: z.record(z.string(), z.string()).optional(),
    /** Only measured in this declared state of the mock: a scene's name, or `start` for the page with no scene. */
    scene: z.string().min(1).optional(),
    /** Measure while hovered. */
    hover: z.boolean().optional(),
    /** Mock: hover the element's closest ancestor matching this, not the element. */
    hoverTarget: z.string().min(1).optional(),
    /** App: the same, as a selector or a part name. */
    appHoverTarget: z.string().min(1).optional(),
    /** Properties (or groups: box, padding, gap, type, border, paint); default all. */
    props: z.array(z.enum(PROP_WORDS)).min(1).optional(),
    /** Distinguishes two entries for one part in the table. */
    label: z.string().min(1).optional(),
    /** Free text for the reader of the mapping. */
    note: z.string().optional(),
  })
  .strict()
  .superRefine((e, ctx) => {
    if (e.part !== undefined && e.slot !== undefined) {
      ctx.addIssue({
        code: "custom",
        message: "name the app side by part OR slot, not both",
      });
    }
    if (e.part === undefined && e.slot === undefined) {
      if (e.app === undefined) {
        ctx.addIssue({
          code: "custom",
          message: "name the app side: part, slot or app (a selector)",
        });
      } else if (e.label === undefined) {
        ctx.addIssue({
          code: "custom",
          message: "an entry named by an app selector alone needs a label",
        });
      }
    }
  });

const SetupWhen = z.record(z.string(), z.string()).optional();

const SetupStepSchema = z.union([
  z
    .object({
      /** Only run under these mock picks (`{ "layout": "list" }`). */
      when: SetupWhen,
      /** Only run in this declared state: a scene, or `start` (the page with no scene). */
      scene: z.string().min(1).optional(),
      /** CSS selector, in the app's document; must match exactly one element. */
      click: z.string().min(1),
      note: z.string().optional(),
    })
    .strict(),
  z
    .object({
      when: SetupWhen,
      scene: z.string().min(1).optional(),
      /**
       * An in-app path the framed app is moved to, its query kept
       * (`/sonata;view.sonata.library=all` — a DataView's view is part of its pane's URL, so
       * a view is reached by address, never by clicking its chip).
       */
      goto: z.string().startsWith("/"),
      note: z.string().optional(),
    })
    .strict(),
  z
    .object({
      when: SetupWhen,
      scene: z.string().min(1).optional(),
      /**
       * CSS selector of a text field, in the app's document (exactly one):
       * it is focused and `text` typed into it key by key, as a person types
       * (a search's query, which no URL holds).
       */
      type: z.string().min(1),
      text: z.string().min(1),
      note: z.string().optional(),
    })
    .strict(),
  z
    .object({
      when: SetupWhen,
      scene: z.string().min(1).optional(),
      /**
       * CSS selector of an element further down a scroller, in the app's
       * document: the scroller is moved down until one is drawn (a windowed
       * list draws a row only near the screen), then the first match is
       * brought to the middle of the scroller.
       */
      scrollTo: z.string().min(1),
      /** CSS selector of the element that scrolls (exactly one). */
      in: z.string().min(1),
      note: z.string().optional(),
    })
    .strict(),
]);

const SampleContentSchema = z
  .object({
    /** CSS selector in the mock's document: the sample content itself (a sample picture), never its chrome. */
    mock: z.string().min(1),
    /** The same content in the app's document (the user's own pictures), left out of the app's coverage. */
    app: z.string().min(1).optional(),
    /** Only under these mock picks. */
    when: SetupWhen,
    /** Only in this declared state: a scene, or `start`. */
    scene: z.string().min(1).optional(),
    /** Why this is sample content: printed beside the count it takes out, on every run. */
    note: z.string().min(1),
  })
  .strict();

/**
 * A correction to the automatic pairing (./matcher.ts): pin a mock element to
 * an app element (the matcher pairs them before any rule), or split them
 * (`split: true` — never paired together; without `app`, the mock element
 * pairs with nothing and is reported missing). Mapping entries are pins
 * already; this is for a pair no entry measures.
 */
const MatchCorrectionSchema = z
  .object({
    mock: z.string().min(1),
    nth: z.number().int().min(0).optional(),
    app: z.string().min(1).optional(),
    appNth: z.number().int().min(0).optional(),
    split: z.literal(true).optional(),
    when: SetupWhen,
    scene: z.string().min(1).optional(),
    /** Why the matcher's own pairing is wrong here: printed with the pair. */
    note: z.string().min(1),
  })
  .strict()
  .refine((c) => c.split === true || c.app !== undefined, {
    message: "a pin names its app element (app), or the entry is a split",
  });

/**
 * Data the mapping's states need, seeded in the build before each state the
 * entry applies to opens (`MappingSeed`, compare's core): a module, from the
 * repo root, under a plugin's `e2e/`, default-exporting the seed.
 */
const SeedSchema = z
  .object({
    module: z
      .string()
      .regex(
        /^plugins\/(?:[^/]+\/)*e2e\/[^/]+\.ts$/,
        "a module under a plugin's e2e/, from the repo root (plugins/…/e2e/<name>.ts)",
      ),
    /** Only before these declared states (scenes, or `start`); absent: every state this mapping measures. */
    scenes: z.array(z.string().min(1)).min(1).optional(),
    /** Only under these mock picks. */
    when: SetupWhen,
    /** What the states need it for: printed when it runs. */
    note: z.string().min(1),
  })
  .strict();

export const MappingSchema = z
  .object({
    proto: z.string(),
    /**
     * Seeds run in the build before a state's session opens, in order: the
     * data its setup steps and parts need (a deck, a round at a given card),
     * so the state measures on any build, never only on one someone seeded.
     */
    seeds: z.array(SeedSchema).optional(),
    /** Clicks made in the app before measuring and capturing, keyed by picks. */
    appSetup: z.array(SetupStepSchema).optional(),
    /**
     * The mock's sample content, left out of coverage: the matched elements
     * only, never their descendants (a badge drawn on a sample picture is
     * chrome, and still counts).
     */
    sampleContent: z.array(SampleContentSchema).optional(),
    /**
     * Every difference the run will not see fixed, decided: a closed kind
     * backed by an open task or an answered user decision, or `open` while
     * nobody has decided it (./decisions.ts). The one way a view, a part one
     * side draws alone, a token group at its defaults or an off value passes.
     */
    decisions: z.array(DecisionEntrySchema).optional(),
    /**
     * Declared states another mapping of the same prototype measures (one
     * mock, two panes): the run does not open them here, and checks that the
     * other mapping exists, maps this prototype and does not hand them off
     * or decide them away itself.
     */
    measuredElsewhere: z
      .array(
        z
          .object({
            scenes: z.array(z.string().min(1)).min(1),
            /** The other mapping, from the repo root. */
            mapping: z.string().endsWith(".parts.json"),
          })
          .strict(),
      )
      .optional(),
    /** Corrections to the automatic pairing: pins and splits. */
    match: z.array(MatchCorrectionSchema).optional(),
    parts: z.array(EntrySchema).min(1),
  })
  .strict();

/** A correction, resolved for this run: each side's element by selector and match index. */
export interface MatchCorrection {
  mock: { selector: string; nth: number };
  app: { selector: string; nth: number } | null;
  split: boolean;
  note: string;
}

/** One app-side setup step that applies to this run's picks. */
export type AppSetupStep =
  | { kind: "click"; click: string; note?: string }
  | { kind: "goto"; goto: string; note?: string }
  | { kind: "type"; type: string; text: string; note?: string }
  | { kind: "scrollTo"; scrollTo: string; in: string; note?: string };

/** One seed that applies to this run's picks and state: run before the state's session opens. */
export interface MappingSeedStep {
  /** The module, from the repo root. */
  module: string;
  note: string;
}

/** A mapping resolved for this run. */
export interface LoadedMapping {
  targets: MetricTarget[];
  seeds: MappingSeedStep[];
  appSetup: AppSetupStep[];
  /** The sample-content selectors that apply to this run, with their notes. */
  sampleContent: { mock: string; app?: string; note: string }[];
  /** Every decision in the file, shape-checked (whatever its picks and state). */
  allDecisions: Decision[];
  /** The decisions that apply under this run's picks in this state (`view` ones: under its picks). */
  decisions: Decision[];
  /** Declared states another mapping measures, with that mapping. */
  measuredElsewhere: { scene: string; mapping: string }[];
  /** Corrections to the automatic pairing that apply here. */
  match: MatchCorrection[];
}

/** Every `when` name / value must be a declared option (and value). */
function whenProblems(
  at: string,
  when: Record<string, string> | undefined,
  options: readonly PrototypeOption[],
): string[] {
  const out: string[] = [];
  for (const [name, value] of Object.entries(when ?? {})) {
    const o = options.find((x) => x.name === name);
    if (!o) out.push(`${at}.when: the prototype declares no option "${name}"`);
    else if (o.kind === "choice" && !o.values.includes(value)) {
      out.push(
        `${at}.when: ${name}=${value} is not one of ${o.values.join(" | ")}`,
      );
    }
  }
  return out;
}

export type MappingEntry = z.infer<typeof EntrySchema>;

/** One entry, resolved for this run. */
export interface MetricTarget {
  key: string;
  /** How the entry names the app side, for the table: `dv.search`, `slot:slider`, or its label. */
  part: string;
  props: MetricProp[];
  /** Compare the part's drawn children (`children` in its props, or no props given). */
  children: boolean;
  mock: SideTarget;
  app: SideTarget;
  hover: boolean;
}

interface SideTarget {
  selector: string;
  nth: number;
  /** Closest-ancestor selector to hover instead of the element; null = the element. */
  hoverTarget: string | null;
}

const partSelector = (part: string): string => `[data-part~="${part}"]`;
const slotSelector = (slot: string): string => `[data-slot="${slot}"]`;

/** The name an entry gives the app side: its part, its slot, else its label. */
function entryName(e: MappingEntry): string {
  if (e.part !== undefined) return e.part;
  if (e.slot !== undefined) return `slot:${e.slot}`;
  if (e.label !== undefined) return e.label;
  throw new Error("a validated entry names its app side");
}

function entryKey(e: MappingEntry): string {
  if (e.label) return e.label;
  return `${entryName(e)}${e.nth ? `[${e.nth}]` : ""}${e.hover ? ":hover" : ""}`;
}

/** The app-side selector: `app` when given, else the part's or slot's hook. */
export function appSelectorOf(e: MappingEntry): string {
  if (e.app !== undefined) return e.app;
  if (e.part !== undefined) return partSelector(e.part);
  if (e.slot !== undefined) return slotSelector(e.slot);
  throw new Error("a validated entry names its app side");
}

/**
 * Read and validate a mapping file against this run: the prototype it names,
 * the options its `when` filters use (declared names and values only), the
 * states its `scene` filters name (declared ones only: `start` or a scene),
 * and unique row keys. Returns the entries whose `when` matches the effective
 * picks (`--options` over the page's defaults) and whose `scene`, if any, is
 * the state measured.
 */
export function loadMapping(
  path: string,
  proto: string,
  options: readonly PrototypeOption[],
  picks: OptionPicks,
  /** Every declared state of the mock: `start`, then each scene's name. */
  states: readonly string[],
  /**
   * The state measured, one of `states` — or null for only the entries no
   * `scene` scopes, the ones that hold in every state.
   */
  state: string | null,
): LoadedMapping {
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    usage(`--metrics ${path}: ${(err as Error).message}`);
  }
  const parsed = MappingSchema.safeParse(json);
  if (!parsed.success) {
    usage(
      `--metrics ${path} is not a parts mapping:\n` +
        parsed.error.issues
          .map((i) => `  ${i.path.join(".")}: ${i.message}`)
          .join("\n"),
    );
  }
  const mapping = parsed.data;
  if (mapping.proto !== proto) {
    usage(
      `--metrics ${path} maps ${mapping.proto}, but --name is ${proto} — pass the mapping kept for this prototype`,
    );
  }

  const effective: Record<string, string> = {};
  for (const o of options) effective[o.name] = picks[o.name] ?? o.default;

  const problems: string[] = [];
  const seen = new Set<string>();
  const targets: MetricTarget[] = [];
  const matches = (
    when: Record<string, string> | undefined,
    onScene: string | undefined,
  ): boolean =>
    Object.entries(when ?? {}).every(([n, v]) => effective[n] === v) &&
    (onScene === undefined || onScene === state);
  const sceneProblems = (at: string, s: string | undefined): string[] =>
    s === undefined || states.includes(s)
      ? []
      : [
          `${at}.scene: the prototype declares no state "${s}" (${states.join(", ")})`,
        ];
  const seeds: MappingSeedStep[] = [];
  (mapping.seeds ?? []).forEach((sd, i) => {
    problems.push(...whenProblems(`seeds.${i}`, sd.when, options));
    for (const sc of sd.scenes ?? [])
      problems.push(...sceneProblems(`seeds.${i}`, sc));
    if (!existsSync(join(REPO_ROOT, sd.module)))
      problems.push(`seeds.${i}.module: no file ${sd.module}`);
    const onState =
      sd.scenes === undefined || (state !== null && sd.scenes.includes(state));
    if (matches(sd.when, undefined) && onState)
      seeds.push({ module: sd.module, note: sd.note });
  });
  const appSetup: AppSetupStep[] = [];
  (mapping.appSetup ?? []).forEach((st, i) => {
    problems.push(...whenProblems(`appSetup.${i}`, st.when, options));
    problems.push(...sceneProblems(`appSetup.${i}`, st.scene));
    if (!matches(st.when, st.scene)) return;
    appSetup.push(
      "click" in st
        ? { kind: "click", click: st.click, note: st.note }
        : "type" in st
          ? { kind: "type", type: st.type, text: st.text, note: st.note }
          : "scrollTo" in st
            ? {
                kind: "scrollTo",
                scrollTo: st.scrollTo,
                in: st.in,
                note: st.note,
              }
            : { kind: "goto", goto: st.goto, note: st.note },
    );
  });
  mapping.parts.forEach((e, i) => {
    const key = entryKey(e);
    if (seen.has(key)) {
      problems.push(
        `parts.${i}: "${key}" twice — give one a "label" (or a different nth)`,
      );
    }
    seen.add(key);
    problems.push(...whenProblems(`parts.${i}`, e.when, options));
    problems.push(...sceneProblems(`parts.${i}`, e.scene));
    if (
      e.hover !== true &&
      (e.hoverTarget !== undefined || e.appHoverTarget !== undefined)
    ) {
      problems.push(
        `parts.${i}: hoverTarget / appHoverTarget without "hover": true`,
      );
    }
    if (!matches(e.when, e.scene)) return;
    const appHover = e.appHoverTarget;
    targets.push({
      key,
      part: entryName(e),
      props: expandProps(e.props),
      children: e.props === undefined || e.props.includes(CHILDREN),
      hover: e.hover === true,
      mock: {
        selector: e.mock,
        nth: e.nth ?? 0,
        hoverTarget: e.hoverTarget ?? null,
      },
      app: {
        selector: appSelectorOf(e),
        nth: e.appNth ?? e.nth ?? 0,
        hoverTarget:
          appHover === undefined
            ? null
            : KNOWN_PARTS.includes(appHover)
              ? partSelector(appHover)
              : appHover,
      },
    });
  });
  const sampleContent: { mock: string; app?: string; note: string }[] = [];
  (mapping.sampleContent ?? []).forEach((c, i) => {
    problems.push(...whenProblems(`sampleContent.${i}`, c.when, options));
    problems.push(...sceneProblems(`sampleContent.${i}`, c.scene));
    if (matches(c.when, c.scene)) {
      sampleContent.push({ mock: c.mock, app: c.app, note: c.note });
    }
  });
  const match: MatchCorrection[] = [];
  (mapping.match ?? []).forEach((c, i) => {
    problems.push(...whenProblems(`match.${i}`, c.when, options));
    problems.push(...sceneProblems(`match.${i}`, c.scene));
    if (!matches(c.when, c.scene)) return;
    match.push({
      mock: { selector: c.mock, nth: c.nth ?? 0 },
      app:
        c.app === undefined
          ? null
          : { selector: c.app, nth: c.appNth ?? c.nth ?? 0 },
      split: c.split === true,
      note: c.note,
    });
  });
  const parsedDecisions = parseDecisions(mapping.decisions ?? [], states);
  problems.push(...parsedDecisions.problems);
  for (const d of parsedDecisions.decisions) {
    problems.push(...whenProblems(d.at, d.when, options));
  }
  const measuredElsewhere = (mapping.measuredElsewhere ?? []).flatMap((m, i) =>
    m.scenes.map((scene) => {
      problems.push(...sceneProblems(`measuredElsewhere.${i}`, scene));
      return { scene, mapping: m.mapping };
    }),
  );
  const handedOff = new Set(measuredElsewhere.map((m) => m.scene));
  (mapping.seeds ?? []).forEach((sd, i) => {
    for (const sc of sd.scenes ?? []) {
      if (handedOff.has(sc))
        problems.push(
          `seeds.${i}: ${sc} is in measuredElsewhere — this mapping never opens it, so its seed belongs in the mapping that measures it`,
        );
    }
  });
  for (const d of parsedDecisions.decisions) {
    if (d.target.on !== "view") continue;
    for (const v of d.target.scenes) {
      if (handedOff.has(v))
        problems.push(
          `${d.at}: view ${v} is also in measuredElsewhere — one or the other`,
        );
    }
  }
  if (problems.length > 0) {
    usage(`--metrics ${path}:\n  ${problems.join("\n  ")}`);
  }
  return {
    targets,
    seeds,
    appSetup,
    sampleContent,
    allDecisions: parsedDecisions.decisions,
    decisions: parsedDecisions.decisions.filter((d) =>
      appliesTo(d, effective, d.target.on === "view" ? null : state),
    ),
    measuredElsewhere,
    match,
  };
}

// --- measuring ------------------------------------------------------------

/** What the page reports for one element — every property, the run picks. */
type RawValues = Record<string, number | string | RawColor>;

/** One side's reading of one entry: its own values and, when asked, its drawn children. */
export interface Measured {
  values: RawValues;
  children: ChildReading | null;
  /**
   * App side only: where each property's value comes from (./value-source.ts)
   * — the winning declaration, and the token group owning its var, if any.
   */
  sources?: Partial<Record<MetricProp, ValueSource>>;
}

/** Which of what an element draws an entry's props compare. */
type Reads = { type: boolean; paint: boolean; size: boolean };

const PAINT_PROPS: ReadonlySet<MetricProp> = new Set<MetricProp>([
  "background-color",
  "box-shadow",
  ...PROP_GROUPS["border-width"],
]);

function readsOf(props: readonly MetricProp[]): Reads {
  return {
    type: props.some(
      (p) => p === "color" || PROP_GROUPS.type.some((t) => t === p),
    ),
    paint: props.some((p) => PAINT_PROPS.has(p)),
    size: props.includes("width") || props.includes("height"),
  };
}

/**
 * What a value the element paints nothing of is drawn by: the ancestor whose
 * fill shows behind it, or whose border lies on its edge — and the side that
 * border is on.
 */
export interface Painter {
  element: string;
  side: Side;
}

/** What decides a box's height or width: a min / max bound, or the flow (a declared size, else its content). */
export interface SizeBy {
  by: "min" | "max" | "flow";
  /** The content box, px: what the children take. */
  content: number;
  /** Padding and border on that axis, px each side: `4+4`. */
  padding: string;
  border: string;
}

/** The page's reading of one entry, before the CDP passes. */
type InPage = Measured & {
  /** Per prop the element paints nothing of, the ancestor drawing what is seen there. */
  painters: Partial<Record<MetricProp, Painter>>;
  sizeBy: { width: SizeBy; height: SizeBy };
};

type RawResult =
  | ({ kind: "ok" } & InPage)
  | { kind: "missing"; count: number; reason: string };

/**
 * Runs IN the frame (serialized — self-contained, the kit installed first).
 * `root` scopes the queries and is the origin of the box; null = the frame's
 * document and viewport (an iframe). `covered` lists the kind (kit.kindOf)
 * of every element the pass compares what it draws of — the entry's (when its
 * props read each thing it draws), its words' (when they read type or ink),
 * its drawn children's — for the coverage pass to count. Kinds, not stamps on
 * the elements: a page that re-renders between this pass and the coverage
 * pass replaces its elements, never their kinds.
 */
function measureInPage(arg: {
  root: string | null;
  items: {
    selector: string;
    nth: number;
    mark: string;
    children: boolean;
    reads: Reads;
  }[];
  wordsAttr: string;
  elementAttr: string;
  painterAttr: string;
}): { results: RawResult[]; covered: string[] } {
  const kit = (window as unknown as { __pmKit: PageKit }).__pmKit;
  const rootEl = arg.root === null ? null : document.querySelector(arg.root);
  if (arg.root !== null && !rootEl) {
    return {
      results: arg.items.map(() => ({
        kind: "missing" as const,
        count: 0,
        reason: `root ${arg.root} not found`,
      })),
      covered: [],
    };
  }
  const scope: ParentNode = rootEl ?? document;
  const origin = rootEl ? rootEl.getBoundingClientRect() : { left: 0, top: 0 };
  const num = (s: string): number => (s === "normal" ? 0 : parseFloat(s));
  const round = (n: number): number => Math.round(n * 100) / 100;
  for (const attr of [arg.wordsAttr, arg.elementAttr, arg.painterAttr]) {
    for (const old of document.querySelectorAll(`[${attr}]`)) {
      old.removeAttribute(attr);
    }
  }

  const covered = new Set<string>();
  const cover = (e: Element): void => {
    covered.add(kit.kindOf(e).key);
  };
  const results = arg.items.map((item): RawResult => {
    let all: NodeListOf<Element>;
    try {
      all = scope.querySelectorAll(item.selector);
    } catch (err) {
      return {
        kind: "missing",
        count: 0,
        reason: `invalid selector: ${(err as Error).message}`,
      };
    }
    const el = all[item.nth];
    if (!el) {
      return {
        kind: "missing",
        count: all.length,
        reason:
          all.length === 0
            ? "matches nothing"
            : `nth ${item.nth} but only ${all.length} match`,
      };
    }
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const words = kit.wordsOf(el);
    // Type and ink are the words' — a chip's label span, not its box.
    const ts = words === null ? cs : getComputedStyle(words);
    // Several entries can share one element (a header and its title): the
    // marks are a token list.
    const mark = (e: Element, attr: string): void => {
      const had = e.getAttribute(attr);
      e.setAttribute(attr, had === null ? item.mark : `${had} ${item.mark}`);
    };
    if (words !== null) mark(words, arg.wordsAttr);
    mark(el, arg.elementAttr);
    // Covered only by what the entry's props compare: a box whose fill and
    // border no prop reads, or a label whose type and ink none does, was
    // not checked however often its element was found.
    const read = (d: string): boolean =>
      d === "box"
        ? item.reads.paint
        : d === "text"
          ? item.reads.type
          : d === "icon"
            ? item.reads.type || item.reads.size
            : item.reads.size;
    if (kit.drawsOf(el).every(read)) cover(el);
    if (item.reads.type && words !== null) cover(words);
    const widest = (
      [
        [cs.borderTopWidth, cs.borderTopStyle, cs.borderTopColor],
        [cs.borderRightWidth, cs.borderRightStyle, cs.borderRightColor],
        [cs.borderBottomWidth, cs.borderBottomStyle, cs.borderBottomColor],
        [cs.borderLeftWidth, cs.borderLeftStyle, cs.borderLeftColor],
      ] as const
    ).reduce<{
      width: number;
      style: string;
      color: string;
      side: string;
    } | null>(
      (best, [w, style, c], i) =>
        num(w) > (best?.width ?? 0)
          ? {
              width: num(w),
              style,
              color: c,
              // Serialized into the page: no module constant reaches here.
              side: ["top", "right", "bottom", "left"][i] ?? "top",
            }
          : best,
      null,
    );
    // What paints what this element does not: a fill showing through it from
    // an ancestor (the player band's colour on its bar wrapper), a border on
    // its edge drawn by an ancestor (a flush sidebar's rule on its
    // container). Marked for CDP, so the source line names that element's
    // declaration rather than the measured one's absence.
    const painters: Partial<Record<string, { element: string; side: string }>> =
      {};
    const paint = (prop: string, p: Element, side: string): void => {
      // A token list of `<mark>:<prop>`: one ancestor can paint for several.
      const had = p.getAttribute(arg.painterAttr);
      const token = `${item.mark}:${prop}`;
      p.setAttribute(arg.painterAttr, had === null ? token : `${had} ${token}`);
      painters[prop] = { element: kit.describe(p), side };
    };
    const limit = rootEl ?? document.documentElement;
    if (kit.color(cs.backgroundColor).rgba?.[3] === 0) {
      for (let p = el.parentElement; p; p = p.parentElement) {
        if (kit.color(getComputedStyle(p).backgroundColor).rgba?.[3] !== 0) {
          paint("background-color", p, "top");
          break;
        }
        if (p === limit) break;
      }
    }
    const SIDE_NAMES = ["top", "right", "bottom", "left"];
    let firstBorder: { element: string; side: string } | undefined;
    for (const side of SIDE_NAMES) {
      const own = num(cs.getPropertyValue(`border-${side}-width`));
      if (own > 0 && cs.getPropertyValue(`border-${side}-style`) !== "none")
        continue;
      const edge = (b: DOMRect): number =>
        side === "top"
          ? b.top
          : side === "right"
            ? b.right
            : side === "bottom"
              ? b.bottom
              : b.left;
      for (let p = el.parentElement; p; p = p.parentElement) {
        // Ancestors only widen: once an edge is off this one, every
        // further one is too.
        if (Math.abs(edge(p.getBoundingClientRect()) - edge(r)) > 1) break;
        const pcs = getComputedStyle(p);
        if (
          num(pcs.getPropertyValue(`border-${side}-width`)) > 0 &&
          pcs.getPropertyValue(`border-${side}-style`) !== "none" &&
          kit.color(pcs.getPropertyValue(`border-${side}-color`)).rgba?.[3] !==
            0
        ) {
          paint(`border-${side}-width`, p, side);
          firstBorder ??= { element: kit.describe(p), side };
          break;
        }
        if (p === limit) break;
      }
    }
    const sizeBy = (axis: "width" | "height") => {
      const [a, b] =
        axis === "height"
          ? (["top", "bottom"] as const)
          : (["left", "right"] as const);
      const pa = num(cs.getPropertyValue(`padding-${a}`));
      const pb = num(cs.getPropertyValue(`padding-${b}`));
      const ba = num(cs.getPropertyValue(`border-${a}-width`));
      const bb = num(cs.getPropertyValue(`border-${b}-width`));
      const size = axis === "height" ? r.height : r.width;
      // A min / max bound is on the content box unless border-box sizing.
      const extra = cs.boxSizing === "border-box" ? 0 : pa + pb + ba + bb;
      // Only a px bound is comparable to the box (a computed `100%` is not
      // 100px).
      const px = (v: string): number =>
        v.endsWith("px") ? parseFloat(v) : Number.NaN;
      const min = px(cs.getPropertyValue(`min-${axis}`));
      const max = px(cs.getPropertyValue(`max-${axis}`));
      const by: "min" | "max" | "flow" =
        Number.isFinite(min) && min > 0 && Math.abs(min + extra - size) <= 0.5
          ? "min"
          : Number.isFinite(max) && Math.abs(max + extra - size) <= 0.5
            ? "max"
            : "flow";
      return {
        by,
        content: round(size - pa - pb - ba - bb),
        padding: `${pa}+${pb}`,
        border: `${ba}+${bb}`,
      };
    };
    const rawRadius = cs.borderTopLeftRadius.endsWith("%")
      ? (parseFloat(cs.borderTopLeftRadius) / 100) * r.width
      : parseFloat(cs.borderTopLeftRadius);
    // The effective radius: a 999px and a 3.35544e+07px pill are both a pill.
    const radius = Math.min(rawRadius, Math.min(r.width, r.height) / 2);
    return {
      kind: "ok",
      values: {
        x: round(r.left - origin.left),
        y: round(r.top - origin.top),
        width: round(r.width),
        height: round(r.height),
        "padding-top": num(cs.paddingTop),
        "padding-right": num(cs.paddingRight),
        "padding-bottom": num(cs.paddingBottom),
        "padding-left": num(cs.paddingLeft),
        "row-gap": num(cs.rowGap),
        "column-gap": num(cs.columnGap),
        "font-size": num(ts.fontSize),
        "font-weight": Number(ts.fontWeight),
        // `normal` is the font's own line: resolved to the px laid out, so a
        // mock's `normal` and an app's 18px compare as numbers.
        "line-height":
          ts.lineHeight === "normal"
            ? kit.normalLineHeight(words ?? el)
            : round(num(ts.lineHeight)),
        "line-height-normal": ts.lineHeight === "normal" ? "yes" : "no",
        // Filled in from CDP: the font the words were actually drawn in.
        "font-family": words === null ? "(no words)" : "",
        "letter-spacing": round(num(ts.letterSpacing)),
        "text-transform": ts.textTransform,
        "border-radius": round(radius),
        "border-top-width": num(cs.borderTopWidth),
        "border-right-width": num(cs.borderRightWidth),
        "border-bottom-width": num(cs.borderBottomWidth),
        "border-left-width": num(cs.borderLeftWidth),
        // Style and colour are the widest side's (a rule's, under a header).
        "border-style": widest === null ? "none" : widest.style,
        "border-color": kit.color(
          widest === null ? cs.borderTopColor : widest.color,
        ),
        // Which side that was, for naming the declaration that sets it.
        "border-side": widest === null ? "top" : widest.side,
        color: kit.color(ts.color),
        "background-color": kit.color(cs.backgroundColor),
        "box-shadow": cs.boxShadow,
        opacity: Number(cs.opacity),
        "words-from":
          words === null
            ? "no words"
            : words === el
              ? "self"
              : kit.describe(words),
      },
      children: item.children ? kit.readChildren(el, cover) : null,
      painters: {
        ...painters,
        // The style and colour compared are the widest side's: with no
        // border here, the first border an ancestor draws on an edge.
        ...(widest === null && firstBorder
          ? { "border-style": firstBorder, "border-color": firstBorder }
          : {}),
      } as InPage["painters"],
      sizeBy: { width: sizeBy("width"), height: sizeBy("height") },
    };
  });
  return { results, covered: [...covered] };
}

/** Runs IN the frame: why the element (or its closest `hoverTarget`) cannot be hovered, or null. */
function hoverMissingInPage(arg: {
  root: string | null;
  selector: string;
  nth: number;
  hoverTarget: string | null;
}): string | null {
  const scope: ParentNode =
    arg.root === null
      ? document
      : (document.querySelector(arg.root) ?? document);
  const el = scope.querySelectorAll(arg.selector)[arg.nth];
  if (!el) return "matches nothing";
  const target = arg.hoverTarget === null ? el : el.closest(arg.hoverTarget);
  if (!target) return `no ancestor matches hover target ${arg.hoverTarget}`;
  return null;
}

/**
 * A side's element as a Playwright locator, re-resolved by its selector at
 * every attempt — never a stamp on the element, which a page remounting it
 * (the Jukebox sidebar, 4×/s) drops before the action lands.
 */
function locate(scope: MetricsScope, selector: string): Locator {
  return scope.root === null
    ? scope.frame.locator(selector)
    : scope.frame.locator(scope.root).locator(selector);
}
/** Stamped by measureInPage on the element drawing an entry's words, for CDP to find. */
const WORDS_ATTR = "data-part-metrics-words";
const ELEMENT_ATTR = "data-part-metrics-el";
/** Stamped on an ancestor painting what an entry's element does not (`<mark>:<prop>` tokens). */
const PAINTER_ATTR = "data-part-metrics-painter";

type CdpNode = {
  nodeId: number;
  nodeType: number;
  attributes?: string[];
  children?: CdpNode[];
  contentDocument?: CdpNode;
  shadowRoots?: CdpNode[];
};

/**
 * An evaluate in the paused frame (Playwright's own waits for the pause to
 * end): `fn` is sent as its source, so it must be self-contained, as for
 * `frame.evaluate`.
 */
type PausedEvaluate = <A, R>(fn: (arg: A) => R, arg: A) => Promise<R>;

/** The function whose `debugger` statement pauses a frame for whileFramePaused. */
const PAUSE_FN = "__partMetricsPause";

/**
 * Run `work` with the frame's scripts paused, and a CDP session that sees the
 * frame's document: the frame's own when it is out of process (the mock,
 * served from its own origin), else the page's, whose pierced document holds
 * same-process frames.
 *
 * Paused, because a measurement marks elements in one evaluate and reads them
 * back over CDP: a page that re-renders between the two replaces the marked
 * element and the mark goes with it (the Jukebox mock remounts its sidebar
 * rows on every 250 ms tick of its player clock — a component defined inside
 * another). The pause is a `debugger` statement evaluated in the frame: it
 * holds the renderer's main thread, so no timer, event or frame callback of
 * the page runs. Protocol calls still run in V8's message loop on pause, but
 * Playwright's evaluates wait for the pause to end, so `work` evaluates
 * through the paused call frame (`evaluate`). In-process frames share the
 * thread, so the page around the frame is paused too.
 *
 * Every document the pause holds is told first (`freeze`, then `resume`
 * once it runs again; `pageLifecycleScript`), as the agent-browser host's
 * idle freeze tells its tabs. The Real app frame is in the canvas page's
 * process, so a pause of it holds the whole equin page for the measuring
 * pass: unannounced, each run's pause (9–33 s) was filed as a frozen main
 * thread (report-1797814988-vf59gq, "unattributed", no JS sampled) and every
 * live update held behind it as a slow-op.
 */
export async function whileFramePaused<T>(
  page: Page,
  frame: Frame,
  work: (cdp: CDPSession, evaluate: PausedEvaluate) => Promise<T>,
): Promise<T> {
  const documents = await framesHeldWith(page, frame);
  let result: T;
  try {
    // Inside the try: a freeze that reached some documents before another
    // failed still owes them their resume.
    await announce(documents, "freeze");
    result = await pauseFrame(page, frame, work);
  } catch (err) {
    // This error is the one thrown: a resume that fails too must not
    // replace it.
    await Promise.allSettled([announce(documents, "resume")]);
    throw err;
  }
  await announce(documents, "resume");
  return result;
}

/** The pause itself, unannounced: only through {@link whileFramePaused}. */
async function pauseFrame<T>(
  page: Page,
  frame: Frame,
  work: (cdp: CDPSession, evaluate: PausedEvaluate) => Promise<T>,
): Promise<T> {
  const cdp: CDPSession = await page
    .context()
    .newCDPSession(frame)
    .catch((err: unknown) => {
      // Playwright refuses a session for an in-process frame: the page's sees it.
      if (
        err instanceof Error &&
        err.message.includes("does not have a separate CDP session")
      ) {
        return page.context().newCDPSession(page);
      }
      throw err;
    });
  try {
    // Before the pause: CSS.enable waits on the page's main thread.
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    await cdp.send("Debugger.enable");
    // Ours is the pause in PAUSE_FN. Any other — the page's own `debugger`
    // statement, which pauses only because this session enabled the
    // debugger — is resumed at once, as it would run with no debugger.
    let strayResumeError: unknown;
    let ours: (callFrameId: string) => void = () => {};
    const paused = new Promise<{ callFrameId: string }>((resolve) => {
      ours = (callFrameId) => resolve({ callFrameId });
    });
    const onPaused = (ev: {
      callFrames: { functionName: string; callFrameId: string }[];
    }): void => {
      const top = ev.callFrames[0];
      if (top?.functionName === PAUSE_FN) ours(top.callFrameId);
      // Sent from an event handler: a failure is kept and thrown once the
      // pause ends.
      else {
        cdp.send("Debugger.resume").catch((err: unknown) => {
          strayResumeError ??= err;
        });
      }
    };
    cdp.on("Debugger.paused", onPaused);
    const held = frame.evaluate(`(function ${PAUSE_FN}() { debugger; })()`);
    const first = await Promise.race([paused, held.then(() => "ran" as const)]);
    if (first === "ran") {
      throw new Error(
        "pausing the frame: its `debugger` statement ran without pausing (is another debugger client skipping pauses?)",
      );
    }
    const { callFrameId } = first;
    const evaluate: PausedEvaluate = async (fn, arg) => {
      const res = await cdp.send("Debugger.evaluateOnCallFrame", {
        callFrameId,
        expression: `(${fn.toString()})(${JSON.stringify(arg)})`,
        returnByValue: true,
      });
      if (res.exceptionDetails) {
        throw new Error(
          `evaluating in the paused frame: ${
            res.exceptionDetails.exception?.description ??
            res.exceptionDetails.text
          }`,
        );
      }
      return res.result.value;
    };
    let result: T;
    try {
      result = await work(cdp, evaluate);
    } catch (err) {
      // Resume before rethrowing, and never let a failed resume hide why
      // the work failed.
      cdp.off("Debugger.paused", onPaused);
      await Promise.allSettled([cdp.send("Debugger.resume"), held]);
      throw err;
    }
    cdp.off("Debugger.paused", onPaused);
    await cdp.send("Debugger.resume");
    await held;
    if (strayResumeError !== undefined) throw strayResumeError;
    return result;
  } finally {
    await cdp.detach();
  }
}

/**
 * Tell each document a pause from outside begins (`freeze`) or ended
 * (`resume`). A frame gone since has nothing left to tell.
 */
async function announce(
  documents: readonly Frame[],
  event: "freeze" | "resume",
): Promise<void> {
  await Promise.all(
    documents
      .filter((f) => !f.isDetached())
      .map((f) => f.evaluate(pageLifecycleScript(event))),
  );
}

/**
 * Every frame a pause of `frame`'s scripts holds: the frames run by the same
 * renderer target as `frame` (the page's, for an in-process frame; a frame's
 * own, out of process). Two targets of one site may share a process too,
 * which no protocol call names: those are not told.
 */
async function framesHeldWith(page: Page, frame: Frame): Promise<Frame[]> {
  const own = new Map<Frame, boolean>();
  const hasOwnTarget = async (f: Frame): Promise<boolean> => {
    if (f === page.mainFrame()) return true;
    const known = own.get(f);
    if (known !== undefined) return known;
    const session = await page
      .context()
      .newCDPSession(f)
      .catch((err: unknown) => {
        if (
          err instanceof Error &&
          err.message.includes("does not have a separate CDP session")
        ) {
          return null;
        }
        throw err;
      });
    if (session) await session.detach();
    own.set(f, session !== null);
    return session !== null;
  };
  const targetOf = async (f: Frame): Promise<Frame> => {
    let at = f;
    while (!(await hasOwnTarget(at))) {
      const parent = at.parentFrame();
      if (!parent)
        throw new Error(
          `frame ${at.url()} has no target of its own and no parent`,
        );
      at = parent;
    }
    return at;
  };
  const target = await targetOf(frame);
  const held: Frame[] = [];
  for (const f of page.frames()) {
    if (f.isDetached()) continue;
    if ((await targetOf(f)) === target) held.push(f);
  }
  return held;
}

let ownersMemo: Promise<Map<string, TokenOwner>> | undefined;
/** The checkout's token vars → their group, read once per run. */
export function tokenOwners(): Promise<Map<string, TokenOwner>> {
  ownersMemo ??= loadTokenOwners();
  return ownersMemo;
}

/**
 * Per mark attribute, each mark → the CDP node carrying it, over the page's
 * pierced document (frames and shadow roots included). Called inside
 * whileFramePaused, so the marked elements are still the page's.
 */
export async function markedNodes(
  cdp: CDPSession,
  attrs: readonly string[],
): Promise<Map<string, Map<string, CdpNode>>> {
  const { root } = await cdp.send("DOM.getDocument", {
    depth: -1,
    pierce: true,
  });
  const found = new Map(attrs.map((a) => [a, new Map<string, CdpNode>()]));
  const walk = (node: CdpNode): void => {
    const a = node.attributes ?? [];
    for (let i = 0; i < a.length; i += 2) {
      const byMark = found.get(a[i] ?? "");
      if (!byMark) continue;
      for (const mark of (a[i + 1] ?? "").split(" ")) {
        byMark.set(mark, node);
      }
    }
    for (const c of node.children ?? []) walk(c);
    for (const c of node.shadowRoots ?? []) walk(c);
    if (node.contentDocument) walk(node.contentDocument);
  };
  walk(root as CdpNode);
  return found;
}

const isSide = (s: string): s is Side =>
  (SIDES as readonly string[]).includes(s);

/**
 * Where each of an app entry's props gets its value: the entry element's
 * declarations, the words element's for type and ink. Called in the same
 * pause as the measurement, while the marks are on the elements.
 */
async function valueSources(
  evaluate: PausedEvaluate,
  items: readonly {
    mark: string;
    props: readonly MetricProp[];
    /** Whether the entry draws words (marked): type and ink are read off them. */
    hasWords: boolean;
    borderSide: Side;
    painters: InPage["painters"];
    sizeBy: InPage["sizeBy"];
  }[],
  owners: ReadonlyMap<string, TokenOwner>,
): Promise<Map<string, Partial<Record<MetricProp, ValueSource>>>> {
  const out = new Map<string, Partial<Record<MetricProp, ValueSource>>>();
  if (items.length === 0) return out;
  const asks = new Map<string, CascadeAsk>();
  const ask = (
    attr: string,
    mark: string,
    lookups: readonly (readonly string[])[],
  ): void => {
    const key = `${attr} ${mark}`;
    const known = asks.get(key)?.lookups ?? [];
    asks.set(key, { key, attr, mark, lookups: [...known, ...lookups] });
  };
  // The style and colour ride on the side's width mark: one ancestor stamped
  // once per side it draws.
  const painterMark = (mark: string, prop: MetricProp, side: Side): string =>
    `${mark}:${
      prop === "border-style" || prop === "border-color"
        ? `border-${side}-width`
        : prop
    }`;
  // No words: type and ink were read off the element itself.
  const attrOf = (hasWords: boolean, prop: MetricProp): string =>
    hasWords && WORDS_PROPS.has(prop) ? WORDS_ATTR : ELEMENT_ATTR;
  for (const item of items)
    for (const prop of item.props) {
      ask(attrOf(item.hasWords, prop), item.mark, [
        ...lookupsOf(prop, item.borderSide),
        ...(prop === "height" || prop === "width"
          ? [...lookupsOf(`min-${prop}`), ...lookupsOf(`max-${prop}`)]
          : []),
      ]);
      const painter = item.painters[prop];
      if (painter)
        ask(
          PAINTER_ATTR,
          painterMark(item.mark, prop, painter.side),
          lookupsOf(prop, painter.side),
        );
    }
  const cascades = cascadesOf(
    [...asks.values()],
    await evaluate(cascadeInPage, cascadeArg([...asks.values()])),
  );
  const cascadeAt = (attr: string, mark: string): Cascade =>
    cascades.get(`${attr} ${mark}`)!;
  for (const item of items) {
    const sources: Partial<Record<MetricProp, ValueSource>> = {};
    for (const prop of item.props) {
      const m = cascadeAt(attrOf(item.hasWords, prop), item.mark);
      let src = sourceOf(m, prop, owners, item.borderSide);
      // A height or width a min / max bound holds: that declaration decides
      // it, not the (absent) height — a tree row at its min-height.
      if (src && (prop === "height" || prop === "width")) {
        const by = item.sizeBy[prop];
        const bound =
          by.by === "flow" ? null : sourceOf(m, `${by.by}-${prop}`, owners);
        // A bound no author declaration sets (the UA's) says nothing: the
        // flow's line is the honest one.
        src =
          bound === null || bound.kind === "none"
            ? { ...src, size: { prop, ...by, by: "flow" } }
            : { ...bound, size: { prop, ...by } };
      }
      // Drawn by an ancestor: that element's declaration is the setting.
      const painter = item.painters[prop];
      if (src && painter) {
        const by = sourceOf(
          cascadeAt(PAINTER_ATTR, painterMark(item.mark, prop, painter.side)),
          prop,
          owners,
          painter.side,
        );
        if (by)
          src = { ...src, paintedBy: { element: painter.element, source: by } };
      }
      if (src) sources[prop] = src;
    }
    out.set(item.mark, sources);
  }
  return out;
}

/**
 * The family each marked element's words were actually drawn in — the
 * platform font with the most glyphs among those Chromium used for the
 * element's text (CDP `CSS.getPlatformFontsForNode`), so a stack whose first
 * family never loaded reads as the fallback it fell to. Called inside
 * whileFramePaused, in the same pause as the evaluate that marked them; a
 * mark not found is an error, not a guess.
 */
async function renderedFamilies(
  cdp: CDPSession,
  marks: readonly string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (marks.length === 0) return out;
  const found = (await markedNodes(cdp, [WORDS_ATTR])).get(WORDS_ATTR);
  if (!found) throw new Error("markedNodes returned no map for the words mark");
  for (const mark of marks) {
    const node = found.get(mark);
    if (node === undefined) {
      throw new Error(
        `rendered family: the words marked ${mark} are not in the page's pierced DOM, though the frame is paused since they were marked`,
      );
    }
    // An element with no box of its own (`display: contents`) answers no
    // fonts: its words are laid out in its text nodes, so read those.
    const fontsOf = async (nodeId: number) =>
      (await cdp.send("CSS.getPlatformFontsForNode", { nodeId })).fonts;
    let fonts = await fontsOf(node.nodeId);
    if (fonts.length === 0) {
      const texts = (node.children ?? []).filter((c) => c.nodeType === 3);
      fonts = (await Promise.all(texts.map((t) => fontsOf(t.nodeId)))).flat();
    }
    const glyphs = new Map<string, number>();
    for (const f of fonts) {
      glyphs.set(f.familyName, (glyphs.get(f.familyName) ?? 0) + f.glyphCount);
    }
    const top = [...glyphs].sort((a, b) => b[1] - a[1])[0]?.[0];
    out.set(mark, top ?? "(no glyphs)");
  }
  return out;
}
/** Long enough for the slowest hover transition the mocks use (.6s). */
const HOVER_SETTLE_MS = 700;

/** One side of the comparison: the frame to measure in and, for a counterpart drawn inline, its root. */
export interface MetricsScope {
  frame: Frame;
  root: string | null;
}

/** Runs IN the frame: how many elements match the setup click's selector. */
function clickCountInPage(arg: { root: string | null; selector: string }): {
  count: number;
  error?: string;
} {
  const scope: ParentNode =
    arg.root === null
      ? document
      : (document.querySelector(arg.root) ?? document);
  let all: NodeListOf<Element>;
  try {
    all = scope.querySelectorAll(arg.selector);
  } catch (err) {
    return { count: 0, error: `invalid selector: ${(err as Error).message}` };
  }
  return { count: all.length };
}

/** Where a scroller stands, the furthest it goes, and how far `selector`'s first match is from its middle (null: not drawn). */
function scrollerInPage(
  scroller: Element,
  selector: string,
): { top: number; max: number; height: number; off: number | null } {
  const box = scroller.getBoundingClientRect();
  const el = scroller.querySelector(selector)?.getBoundingClientRect();
  return {
    top: scroller.scrollTop,
    max: scroller.scrollHeight - scroller.clientHeight,
    height: scroller.clientHeight,
    off:
      el === undefined
        ? null
        : el.top + el.height / 2 - (box.top + box.height / 2),
  };
}

/** How long a target may take to be drawn and centred, however slow each turn of the wheel lands. */
const SCROLL_TO_MS = 30_000;

/**
 * Scroll `inside` down until `target` is drawn, then bring it to the middle
 * (or as near as the scroller's top or end lets it come). With the mouse's
 * wheel, as a person does: an app that keeps its scroll place puts back an
 * offset a script sets. Returns why it could not, or null.
 */
export async function scrollToTarget(
  page: Page,
  inside: Locator,
  target: string,
): Promise<string | null> {
  await inside.hover({ timeout: 5000 });
  // Reads 150 ms apart. A turn of the wheel is given a second to land before
  // the next: several landing at once could pass a row before it is drawn.
  const reads = Math.ceil(SCROLL_TO_MS / 150);
  let turned: { from: number; read: number } | null = null;
  for (let read = 0; read < reads; read++) {
    const at = await inside.evaluate(scrollerInPage, target);
    const by = at.off ?? at.height * 0.8;
    // Only the scroller's limit is its end, never a turn that has not landed.
    const spent = by > 0 ? at.top >= at.max - 1 : at.top <= 1;
    if (at.off !== null && (Math.abs(at.off) <= 1 || spent)) return null;
    if (spent) return "matches nothing down to the scroller's end";
    const landing =
      turned !== null && at.top === turned.from && read - turned.read < 7;
    if (!landing) {
      turned = { from: at.top, read };
      await page.mouse.wheel(0, by);
    }
    await page.waitForTimeout(150);
  }
  return `not drawn in the middle of the scroller after ${SCROLL_TO_MS / 1000} s`;
}

/** After a setup step: load, two animation frames, a pause. */
async function settleApp(page: Page, scope: MetricsScope): Promise<void> {
  await scope.frame.waitForLoadState("load");
  await scope.frame.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await page.waitForTimeout(500);
}

/** What a setup step is, in the words its failure line starts with. */
function describeStep(step: AppSetupStep): string {
  switch (step.kind) {
    case "goto":
      return `app setup goto ${step.goto}`;
    case "click":
      return `app setup click ${step.click}`;
    case "type":
      return `app setup type "${step.text}" into ${step.type}`;
    case "scrollTo":
      return `app setup scroll ${step.in} to ${step.scrollTo}`;
  }
}

/**
 * Why a step threw, for its state's failure line. A Playwright action that
 * timed out names what kept it from acting — its call log's own words
 * (`<div class="fc-deck-modes">…</div> intercepts pointer events`, `element
 * is not visible`), the last one it logged — so the mapping's author knows
 * what covers the element. Anything else keeps its stack: a bug in the run
 * is still read as one.
 */
export function stepErrorReason(err: unknown): string {
  if (!(err instanceof Error)) return `threw ${String(err)}`;
  if (!(err instanceof playwrightErrors.TimeoutError)) {
    return err.stack ?? `${err.name}: ${err.message}`;
  }
  // Playwright dims its call log on a terminal (FORCE_COLOR too), wrapping
  // each line in escape codes: read the words, not the styling.
  const [head = "", ...rest] = stripVTControlCharacters(err.message).split(
    "\n",
  );
  const log = rest
    .map((l) => l.replace(/^\s*(?:\d+ × )?-?\s*/, "").trim())
    .filter((l) => l.length > 0 && l !== "Call log:");
  // Every reason Playwright's actionability loop logs for not acting
  // (coreBundle's retry loop): covered, not visible / enabled / stable /
  // editable, inert, detached, outside the viewport, an option missing.
  // Each distinct one, in the order first logged: retries alternate (an
  // element covered while it animates, then not stable), and the mapping's
  // author needs every one.
  const blockers = [
    ...new Set(
      log.filter((l) =>
        /intercepts pointer events|^element (?!is visible, enabled and stable)(?:is |was )|outside of the viewport|did not find some options|option being selected is not enabled/.test(
          l,
        ),
      ),
    ),
  ];
  return blockers.length === 0
    ? head.trim()
    : `${head.trim()} — ${blockers.join("; ")}`;
}

/** What setup made of the app: every step ran, or the one that did not and why. */
export type AppSetupOutcome =
  { kind: "done" } | { kind: "failed"; step: string; reason: string };

/**
 * One step, acting on the app. Returns why it could not act when that is
 * known without acting (its selector matches no one element), else null; an
 * action that fails throws, and runAppSetup turns that into the step's
 * failure too.
 */
async function performStep(
  page: Page,
  scope: MetricsScope,
  step: AppSetupStep,
): Promise<string | null> {
  if (step.kind === "goto") {
    if (scope.root !== null) {
      return "the counterpart is not a framed app (an inline exhibit has no URL to move)";
    }
    const url = new URL(scope.frame.url());
    url.pathname = step.goto;
    console.log(`app setup: goto ${step.goto}`);
    await scope.frame.goto(url.toString());
    // A goto reboots the app in the frame: wait for its reads to land too.
    await waitForNetworkIdle(page);
    await settleApp(page, scope);
    return null;
  }
  const selector =
    step.kind === "type"
      ? step.type
      : step.kind === "scrollTo"
        ? step.in
        : step.click;
  const res = await scope.frame.evaluate(clickCountInPage, {
    root: scope.root,
    selector,
  });
  if (res.count !== 1) {
    return (
      res.error ??
      (res.count === 0
        ? "matches nothing"
        : `matches ${res.count} elements, needs exactly one`)
    );
  }
  if (step.kind === "scrollTo") {
    console.log(`app setup: scroll ${step.in} to ${step.scrollTo}`);
    const reason = await scrollToTarget(
      page,
      locate(scope, step.in),
      step.scrollTo,
    );
    if (reason !== null) return reason;
    // The rows it brought in read their own data.
    await waitForNetworkIdle(page);
    await settleApp(page, scope);
    return null;
  }
  if (step.kind === "type") {
    console.log(`app setup: type "${step.text}" into ${step.type}`);
    await locate(scope, step.type).pressSequentially(step.text, {
      timeout: 5000,
    });
    // A field answering as it is typed (a search): its reads land too.
    await waitForNetworkIdle(page);
    await settleApp(page, scope);
    return null;
  }
  console.log(`app setup: click ${step.click}`);
  // Playwright's click (strict: one element), re-resolving the selector
  // until the element is visible, stable and reachable.
  await locate(scope, step.click).click({ timeout: 5000 });
  await settleApp(page, scope);
  return null;
}

/**
 * Make the app-side setup steps, in order, in the counterpart's scope. Each
 * click, type or scroller selector must match exactly one element; after each step the
 * app settles (load, two animation frames, a pause). Nothing is undone: the
 * steps' own effect is the state to measure.
 *
 * A step is the state's to fail, never the run's: whatever stops it — a
 * selector matching no one element, a click timing out on an element another
 * covers, a goto refused, a settle that throws — is the outcome's `failed`
 * arm, naming the step, and the steps after it do not run. So no step kind,
 * present or added later, can end a run measuring other states.
 */
export async function runAppSetup(
  page: Page,
  scope: MetricsScope,
  steps: readonly AppSetupStep[],
): Promise<AppSetupOutcome> {
  for (const step of steps) {
    let reason: string | null;
    try {
      reason = await performStep(page, scope, step);
    } catch (err) {
      reason = stepErrorReason(err);
    }
    if (reason !== null) {
      return { kind: "failed", step: describeStep(step), reason };
    }
  }
  return { kind: "done" };
}

export interface Missing {
  side: "mock" | "app";
  key: string;
  selector: string;
  nth: number;
  reason: string;
}

/**
 * Measure every target on one side: the resting ones in one evaluate, then
 * each hover target alone (hover, settle, measure, move away) — after the
 * resting pass, so a hover's scroll-into-view cannot shift a resting box.
 */
export async function measureSide(
  page: Page,
  scope: MetricsScope,
  side: "mock" | "app",
  targets: readonly MetricTarget[],
): Promise<{
  values: Map<string, Measured>;
  missing: Missing[];
  covered: CoveredKinds;
}> {
  await scope.frame.evaluate(installPageKit, MAX_CHILDREN_IN_PAGE);
  // Only the app's values have a theme setting to name.
  const owners = side === "app" ? await tokenOwners() : null;
  const values = new Map<string, Measured>();
  const missing: Missing[] = [];
  const covered: CoveredKinds = { resting: new Set(), hovered: new Set() };
  /** A token naming the target (its key may hold spaces). */
  const markOf = (t: MetricTarget): string => `${side}-${targets.indexOf(t)}`;
  /**
   * Measure `ts` in the frame and take the results, the words' rendered
   * family read in the same pause, while they are still marked.
   */
  const measureAll = (
    ts: readonly MetricTarget[],
    into: Set<string>,
  ): Promise<void> =>
    whileFramePaused(page, scope.frame, async (cdp, evaluate) => {
      const { results, covered: kinds } = await evaluate(measureInPage, {
        root: scope.root,
        items: ts.map((t) => ({
          selector: t[side].selector,
          nth: t[side].nth,
          mark: markOf(t),
          children: t.children,
          reads: readsOf(t.props),
        })),
        wordsAttr: WORDS_ATTR,
        elementAttr: ELEMENT_ATTR,
        painterAttr: PAINTER_ATTR,
      });
      for (const k of kinds) into.add(k);
      const marks = ts.flatMap((t, i) => {
        const res = results[i];
        return res?.kind === "ok" && res.values["font-family"] === ""
          ? [markOf(t)]
          : [];
      });
      const families = await renderedFamilies(cdp, marks);
      const sources =
        owners === null
          ? new Map<string, Partial<Record<MetricProp, ValueSource>>>()
          : await valueSources(
              evaluate,
              ts.flatMap((t, i) => {
                const res = results[i];
                if (res?.kind !== "ok") return [];
                const side = String(res.values["border-side"]);
                if (!isSide(side)) {
                  throw new Error(`${t.key}: measured border side ${side}`);
                }
                return [
                  {
                    mark: markOf(t),
                    props: t.props,
                    hasWords: res.values["words-from"] !== "no words",
                    borderSide: side,
                    painters: res.painters,
                    sizeBy: res.sizeBy,
                  },
                ];
              }),
              owners,
            );
      ts.forEach((t, i) =>
        take(t, results[i], families, sources.get(markOf(t))),
      );
    });
  const take = (
    t: MetricTarget,
    res: RawResult | undefined,
    families: Map<string, string>,
    sources: Partial<Record<MetricProp, ValueSource>> | undefined,
  ): void => {
    const s = t[side];
    if (!res) throw new Error(`no measurement returned for ${t.key}`);
    if (res.kind === "ok") {
      const family =
        res.values["font-family"] === ""
          ? families.get(markOf(t))
          : res.values["font-family"];
      if (family === undefined) {
        throw new Error(`${t.key}: no rendered family read for its words`);
      }
      values.set(t.key, {
        values: {
          ...res.values,
          "font-family": family,
          "box-shadow": normalizeBoxShadow(String(res.values["box-shadow"])),
        },
        children: res.children,
        ...(sources ? { sources } : {}),
      });
    } else {
      missing.push({
        side,
        key: t.key,
        selector: s.selector,
        nth: s.nth,
        reason: res.reason,
      });
    }
  };

  await measureAll(
    targets.filter((t) => !t.hover),
    covered.resting,
  );

  for (const t of targets.filter((x) => x.hover)) {
    const s = t[side];
    await page.mouse.move(0, 0);
    const why = await scope.frame.evaluate(hoverMissingInPage, {
      root: scope.root,
      selector: s.selector,
      nth: s.nth,
      hoverTarget: s.hoverTarget,
    });
    if (why !== null) {
      missing.push({
        side,
        key: t.key,
        selector: s.selector,
        nth: s.nth,
        reason: why,
      });
      continue;
    }
    const el = locate(scope, s.selector).nth(s.nth);
    // The closest ancestor-or-self matching hoverTarget: ancestor-or-self is
    // in document order, so the last one is the closest.
    await (
      s.hoverTarget === null
        ? el
        : el
            .locator("xpath=ancestor-or-self::*")
            .and(scope.frame.locator(s.hoverTarget))
            .last()
    ).hover({ timeout: 5000 });
    await page.waitForTimeout(HOVER_SETTLE_MS);
    // Measured hovered: covers the kind's hover state, not its resting look.
    await measureAll([t], covered.hovered);
    await page.mouse.move(0, 0);
  }
  await scope.frame.evaluate(
    (attrs) => {
      for (const attr of attrs) {
        for (const old of document.querySelectorAll(`[${attr}]`)) {
          old.removeAttribute(attr);
        }
      }
    },
    [WORDS_ATTR, ELEMENT_ATTR, PAINTER_ATTR],
  );
  return { values, missing, covered };
}

// --- comparing ------------------------------------------------------------

/** The properties read off the element drawing the words, not the entry's box. */
const WORDS_PROPS: ReadonlySet<MetricProp> = new Set<MetricProp>([
  ...PROP_GROUPS.type,
  "color",
]);

/**
 * Every (target, prop) row, then each target's drawn-children rows. A border
 * colour or style under no border on either side is not compared.
 */
export function compareMetrics(
  targets: readonly MetricTarget[],
  mock: Map<string, Measured>,
  app: Map<string, Measured>,
  tol: Tolerance,
): MetricRow[] {
  const rows: MetricRow[] = [];
  const boxOf = (v: RawValues): Box => ({
    x: Number(v.x),
    y: Number(v.y),
    width: Number(v.width),
    height: Number(v.height),
  });
  const placed: Placed[] = [];
  for (const t of targets) {
    const mm = mock.get(t.key);
    const am = app.get(t.key);
    if (mm && am) {
      placed.push({
        key: t.key,
        hover: t.hover,
        mock: boxOf(mm.values),
        app: boxOf(am.values),
      });
    }
  }
  const parents = positionParents(placed);
  const sameBox = (p: Box, q: Box): boolean =>
    Math.abs(p.x - q.x) <= 0.5 &&
    Math.abs(p.y - q.y) <= 0.5 &&
    Math.abs(p.width - q.width) <= 0.5 &&
    Math.abs(p.height - q.height) <= 0.5;
  const inset = (n: number): number => Math.round(n * 100) / 100;
  for (const t of targets) {
    const mm = mock.get(t.key);
    const am = app.get(t.key);
    if (!mm || !am) continue;
    let m = mm.values;
    let a = am.values;
    // x / y as the inset from the enclosing mapped part's content box (inside
    // its border and padding), so a part shifted by something above it — or
    // by its parent's own padding, a row of its own — is not a row per part
    // inside it.
    const parent = parents.get(t.key) ?? null;
    const pm = parent === null ? undefined : mock.get(parent);
    const pa = parent === null ? undefined : app.get(parent);
    const contentOrigin = (v: RawValues): { x: number; y: number } => ({
      x:
        Number(v.x) +
        Number(v["border-left-width"]) +
        Number(v["padding-left"]),
      y: Number(v.y) + Number(v["border-top-width"]) + Number(v["padding-top"]),
    });
    if (pm && pa) {
      // A parent on the very box (two entries on one element, a child
      // laid at inset 0 over a padded parent) is read from its edge: its
      // padding would otherwise come back as a position row.
      const same =
        sameBox(boxOf(pm.values), boxOf(mm.values)) &&
        sameBox(boxOf(pa.values), boxOf(am.values));
      const om = same ? boxOf(pm.values) : contentOrigin(pm.values);
      const oa = same ? boxOf(pa.values) : contentOrigin(pa.values);
      m = { ...m, x: inset(Number(m.x) - om.x), y: inset(Number(m.y) - om.y) };
      a = { ...a, x: inset(Number(a.x) - oa.x), y: inset(Number(a.y) - oa.y) };
    }
    for (const prop of t.props) {
      if (
        (prop === "border-color" || prop === "border-style") &&
        m["border-style"] === "none" &&
        a["border-style"] === "none"
      ) {
        continue;
      }
      const mv = m[prop];
      const av = a[prop];
      if (mv === undefined || av === undefined) {
        throw new Error(`${t.key}: no ${prop} measured`);
      }
      const compared = compareValue(PROP_KIND[prop], mv, av, tol, t.key);
      if (prop === "line-height") {
        // Resolved from `normal` to px: said, so a reader knows why a
        // number stands where the CSS reads a word.
        if (m["line-height-normal"] === "yes") compared.mock += " (normal)";
        if (a["line-height-normal"] === "yes") compared.app += " (normal)";
      }
      rows.push({
        part: t.part,
        key: t.key,
        prop,
        ...compared,
        ...((prop === "x" || prop === "y") && pm && pa && parent !== null
          ? { relativeTo: parent }
          : {}),
        ...(am.sources?.[prop]
          ? {
              appSource: describeSource(prop, am.sources[prop]),
              appSettings: settingsReadBy(am.sources[prop]),
            }
          : {}),
        ...(WORDS_PROPS.has(prop)
          ? {
              wordsFrom: {
                mock: String(m["words-from"]),
                app: String(a["words-from"]),
              },
            }
          : {}),
      });
    }
    if (mm.children && am.children) {
      rows.push(
        ...compareChildren(t.part, t.key, mm.children, am.children, tol),
      );
    }
  }
  return rows;
}

// --- coverage --------------------------------------------------------------

/** The kinds (kindOf keys) one side's measuring passes read, at rest and hovered. */
export interface CoveredKinds {
  resting: Set<string>;
  hovered: Set<string>;
}

/** What the run measured of the mock, and what it did not. */
export interface Coverage extends CoverageInPage {
  mapped: number;
  /** Kinds the matcher only found missing or extra: neither measured nor a hole. */
  reported: number;
  total: number;
}

/**
 * One side's coverage: the kinds the matcher's pairs compared (`matched`,
 * ./compared.ts) and those the mapping's entries read (none with no mapping).
 * A kind with an instance nothing compared is unmeasured, whatever else read
 * another of it.
 */
export async function measureCoverage(
  scope: MetricsScope,
  side: "mock" | "app",
  covered: CoveredKinds | null,
  matched: SideMeasure,
  sampleContent: readonly string[],
  /** What this side draws and the other does not, decided (a `mock` / `app` decision): whole subtrees left out. */
  sideOnly: readonly string[] = [],
  /** What this side draws and the other does not, written `open` (not decided yet): whole subtrees left out, listed as open. */
  openSideOnly: readonly string[] = [],
): Promise<Coverage> {
  await scope.frame.evaluate(installPageKit, MAX_CHILDREN_IN_PAGE);
  const holes = new Set(matched.unmeasured);
  const res = await scope.frame.evaluate(coverageInPage, {
    root: scope.root,
    covered: [...new Set([...(covered?.resting ?? []), ...matched.measured])]
      // The mapping reads one instance; a hole is another nothing looked at.
      .filter((k) => !holes.has(k)),
    reported: matched.reported,
    hoverCovered: [...(covered?.hovered ?? [])],
    sampleContent: [...sampleContent],
    sideOnly: [...sideOnly],
    openSideOnly: [...openSideOnly],
    hoverRules: side === "mock",
  });
  return {
    ...res,
    mapped: res.kinds.filter((k) => k.covered).length,
    reported: res.kinds.filter((k) => !k.covered && k.reported).length,
    total: res.kinds.length,
  };
}

/**
 * The coverage block of the transcript: N of M kinds, every unmapped one
 * (where it sits, how many, what it draws, a sample of its words), the sample
 * content left out and why, what no selector can reach, and the hover states
 * measured or not.
 */
export function coverageText(
  c: Coverage,
  side: "mock" | "app",
  notes: ReadonlyMap<string, string>,
  /** Per area, how much was compared (./compared.ts `measureText`). */
  areas: readonly string[] = [],
): string {
  const out: string[] = [];
  const instances = c.kinds.reduce((n, k) => n + k.count, 0);
  out.push(
    `coverage ${side === "mock" ? "(mock)" : "(app) "}: ${c.mapped} of ${c.total} visible ${side} element kinds measured (${instances} elements)${c.reported > 0 ? `, ${c.reported} only missing or extra` : ""}`,
    ...areas,
  );
  const unmapped = c.kinds.filter((k) => !k.covered && !k.reported);
  if (unmapped.length > 0) {
    out.push(
      side === "mock"
        ? `  not measured (${unmapped.length}) — pair each (a "match" pin) or map it, or the run does not judge it:`
        : `  drawn by the app, compared with nothing (${unmapped.length}) — pair each with its mock counterpart (a "match" pin), or decide it (on: app):`,
    );
    const w = Math.min(64, Math.max(...unmapped.map((k) => k.display.length)));
    for (const k of unmapped) {
      const name =
        k.display.length > w ? `…${k.display.slice(-(w - 1))}` : k.display;
      out.push(
        `    ${name.padEnd(w)}  ×${String(k.count).padEnd(3)} ${k.draws.join("+").padEnd(9)} ${
          k.sample ? `"${k.sample}"` : ""
        }`.trimEnd(),
      );
    }
  }
  if (c.unmappedParts.length > 0) {
    out.push(
      side === "mock"
        ? `  unmeasured parts, largest first — nothing looked at each until a pin pairs it, an entry maps it or a decision covers it:`
        : `  unread parts of the app, largest first:`,
    );
    out.push(...unmappedPartsText(c.unmappedParts, UNMAPPED_PARTS_SHOWN));
  }
  for (const l of c.openSideOnly) {
    out.push(
      `  OPEN, drawn by the ${side} only (an open item, not decided): ${l.selector} ×${l.count} — ${notes.get(l.selector) ?? ""}`,
    );
  }
  for (const s of c.sampleContent) {
    out.push(
      `  sample content, not measured: ${s.selector} ×${s.count} — ${notes.get(s.selector) ?? ""}`,
    );
  }
  for (const s of c.sideOnly) {
    out.push(
      `  DECIDED DIFFERENCE, drawn by the ${side} only: ${s.selector} ×${s.count} — ${notes.get(s.selector) ?? ""}`,
    );
  }
  if (c.pseudo.length > 0) {
    out.push(
      `  not readable (::before / ::after draw them; no selector reaches one): ${c.pseudo
        .map((p) => `${p.display} ×${p.count}`)
        .join(", ")}`,
    );
  }
  if (c.hover.length > 0) {
    const notHovered = c.hover.filter((h) => !h.covered);
    out.push(
      `  hover states: ${c.hover.length - notHovered.length} of ${c.hover.length} kinds a :hover rule restyles measured hovered${
        notHovered.length > 0
          ? `; not: ${notHovered.map((h) => h.display).join(", ")}`
          : ""
      }`,
    );
  }
  if (c.unreadableSheets.length > 0) {
    out.push(
      `  stylesheets not readable (cross-origin), their :hover rules unknown: ${c.unreadableSheets.join(", ")}`,
    );
  }
  return out.join("\n");
}

const clip = (s: string, n: number): string =>
  s.length <= n ? s : `${s.slice(0, n - 1)}…`;

/** A part's area against the view's: `14.2% of the view`, or `1.7× the view` for a list running below the fold. */
export const shareText = (share: number): string =>
  share >= 100
    ? `${(share / 100).toFixed(1)}× the view`
    : `${share}% of the view`;

/** How many unmapped parts a coverage block and a verdict line name. */
export const UNMAPPED_PARTS_SHOWN = 8;

/**
 * The unmapped parts, one line each: where it sits, how many, its box and
 * share of the view, how many unmeasured kinds it holds, a sample of its
 * words — the first `shown`, then how many more.
 */
export function unmappedPartsText(
  parts: readonly UnmappedPart[],
  shown: number,
): string[] {
  const head = parts.slice(0, shown);
  const w = Math.min(56, Math.max(4, ...head.map((p) => p.display.length)));
  const out = head.map((p, i) => {
    const name =
      p.display.length > w ? `…${p.display.slice(-(w - 1))}` : p.display;
    const where = `${p.box.w}×${p.box.h} at ${p.box.x},${p.box.y}`.padEnd(22);
    return p.container
      ? `    ${String(i + 1).padStart(2)}. ${name.padEnd(w)}  ×${String(p.count).padEnd(3)} ${where} its own fill / border only (a container: it holds measured parts or spans over a third of the view)`
      : `    ${String(i + 1).padStart(2)}. ${name.padEnd(w)}  ×${String(p.count).padEnd(3)} ${where} ${shareText(p.share).padEnd(17)} ${p.kinds} kind${p.kinds === 1 ? "" : "s"}${p.sample ? `  "${p.sample}"` : ""}`;
  });
  if (parts.length > shown) {
    out.push(
      `    … and ${parts.length - shown} smaller (${COVERAGE_JSON_HINT})`,
    );
  }
  return out;
}

const COVERAGE_JSON_HINT = "every one in <out>-coverage.json";

/** The transcript table: part · prop · mock · app · Δ · ok, a part's name once per block. */
export function metricsTableText(rows: readonly MetricRow[]): string {
  // A position names the part it is read inside (./positions.ts).
  const propOf = (r: MetricRow): string =>
    r.relativeTo === undefined
      ? r.prop
      : `${r.prop} in ${clip(r.relativeTo, 32)}`;
  const cols = {
    part: Math.min(52, Math.max(4, ...rows.map((r) => r.key.length))),
    prop: Math.max(4, ...rows.map((r) => propOf(r).length)),
    mock: Math.min(28, Math.max(4, ...rows.map((r) => r.mock.length))),
    app: Math.min(28, Math.max(3, ...rows.map((r) => r.app.length))),
    delta: Math.max(1, ...rows.map((r) => r.delta.length)),
  };
  const line = (
    part: string,
    prop: string,
    mock: string,
    app: string,
    delta: string,
    ok: string,
  ): string =>
    [
      clip(part, cols.part).padEnd(cols.part),
      prop.padEnd(cols.prop),
      clip(mock, cols.mock).padEnd(cols.mock),
      clip(app, cols.app).padEnd(cols.app),
      delta.padStart(cols.delta),
      ok,
    ]
      .join("  ")
      .trimEnd();
  const out = [line("part", "prop", "mock", "app", "Δ", "ok")];
  let last = "";
  for (const r of rows) {
    out.push(
      line(
        r.key === last ? "" : r.key,
        propOf(r),
        r.mock,
        r.app,
        r.delta,
        r.unread ? "?" : r.ok ? "ok" : "✗",
      ),
    );
    // What to change for an off value: the setting that owns the app's.
    if (!r.ok && !r.unread && r.appSource !== undefined) {
      out.push(`${" ".repeat(cols.part + 2)}↳ app ${r.appSource}`);
    }
    last = r.key;
  }
  return out.join("\n");
}

// --- what sets a pair's difference (./open-items.ts) ---------------------------

/** `Name@file:line`, as the build stamps it (`file:line` where no component names it). */
function parseCallsite(stamp: string): Callsite {
  const m = /^(?:([^@/]*)@)?(.+):(\d+)$/.exec(stamp);
  if (!m) throw new Error(`trace: "${stamp}" is no Name@file:line owner stamp`);
  return { name: m[1] ?? "", file: m[2]!, line: m[3]! };
}

/** A traced property as `sourceOf` takes it: one side's colour is `border-color` off that side. */
function sidedProp(prop: string): [prop: string, side: Side] {
  const side = /^border-(top|right|bottom|left)-color$/.exec(prop)?.[1];
  return side !== undefined && isSide(side)
    ? ["border-color", side]
    : [prop, "top"];
}

/** Marks the elements a trace reads, for finding them again in the page. */
const TRACE_ATTR = "data-part-metrics-trace";

/**
 * Where each requested app element's props get their values (./value-source.ts),
 * and the value every token holds in each theme scope those elements sit in.
 * The elements are the ones the last tree read of this frame kept
 * (`TREE_ELEMENTS_GLOBAL`): read in one pause of the frame, after the trees.
 */
export async function readTraces(
  page: Page,
  scope: MetricsScope,
  requests: readonly TraceRequest[],
): Promise<{
  reads: Map<string, TraceRead>;
  tokenValues: Map<string, TokenValue>[];
}> {
  const owners = await tokenOwners();
  const reads = new Map<string, TraceRead>();
  if (requests.length === 0) return { reads, tokenValues: [] };
  return whileFramePaused(page, scope.frame, async (_cdp, evaluate) => {
    const marked = await evaluate(markTracesInPage, {
      requests: [...requests],
      attr: TRACE_ATTR,
      global: TREE_ELEMENTS_GLOBAL,
      vars: [...owners.keys()],
    });
    try {
      const asks = requests.flatMap((req, i): CascadeAsk[] =>
        marked.found[i]
          ? [
              {
                key: req.key,
                attr: TRACE_ATTR,
                mark: req.key,
                lookups: req.props.flatMap((p) => lookupsOf(...sidedProp(p))),
              },
            ]
          : [],
      );
      const cascades = cascadesOf(
        asks,
        await evaluate(cascadeInPage, cascadeArg(asks)),
      );
      for (const [i, req] of requests.entries()) {
        const at = marked.found[i];
        if (!at) {
          reads.set(req.key, { kind: "gone" });
          continue;
        }
        const m = cascades.get(req.key)!;
        const props: Extract<TraceRead, { kind: "read" }>["props"] = {};
        for (const prop of req.props) {
          const [name, side] = sidedProp(prop);
          const source = sourceOf(m, name, owners, side);
          props[prop] = {
            source,
            picks: source ? themePicks(m, source, owners) : [],
            px: at.px[prop] ?? null,
          };
        }
        reads.set(req.key, {
          kind: "read",
          element: at.el,
          classes: at.classes,
          root: at.root,
          stamped: at.stamped,
          source: at.source === null ? null : parseCallsite(at.source),
          owner: at.owner === null ? null : parseCallsite(at.owner),
          usedAt: at.usedAt === null ? null : parseCallsite(at.usedAt),
          props,
        });
      }
    } finally {
      await evaluate(unmarkInPage, TRACE_ATTR);
    }
    return {
      reads,
      tokenValues: marked.values.map(
        (v) => new Map(Object.entries(v)) as Map<string, TokenValue>,
      ),
    };
  });
}

/** Runs IN the paused frame: marks each requested element, and reads every token's value in each theme scope they sit in. */
function markTracesInPage(arg: {
  requests: TraceRequest[];
  attr: string;
  global: string;
  vars: string[];
}): {
  found: ({
    el: string;
    classes: string[];
    root: number;
    stamped: boolean;
    source: string | null;
    owner: string | null;
    usedAt: string | null;
    px: Record<string, number>;
  } | null)[];
  values: Record<string, TokenValue>[];
} {
  const kit = (window as unknown as { __pmKit: PageKit }).__pmKit;
  const els = (window as unknown as Record<string, Element[] | undefined>)[
    arg.global
  ];
  const roots: Element[] = [];
  /** The build's owner stamps above the element, nearest first (a boxless lineage marker carries the framework's own: skipped). */
  const ownersOf = (el: Element): string[] => {
    const out: string[] = [];
    for (
      let m = el.closest<HTMLElement>("[data-ui-owner]");
      m;
      m = m.parentElement?.closest<HTMLElement>("[data-ui-owner]") ?? null
    )
      if (m.dataset.lineageBoxless === undefined) out.push(m.dataset.uiOwner!);
    return out;
  };
  const found = arg.requests.map((r) => {
    const el = els?.[r.node];
    if (!el || !el.isConnected) return null;
    const t =
      r.on === "words"
        ? (kit.wordsOf(el) ?? el)
        : r.on === "parent"
          ? (el.parentElement ?? el)
          : el;
    t.setAttribute(
      arg.attr,
      `${t.getAttribute(arg.attr) ?? ""} ${r.key}`.trim(),
    );
    const root = t.closest("[data-theme-scope]") ?? document.documentElement;
    let ri = roots.indexOf(root);
    if (ri < 0) {
      ri = roots.length;
      roots.push(root);
    }
    const cls = [...t.classList]
      .filter((c) => !c.includes(":"))
      .slice(0, 2)
      .map((c) => `.${c}`)
      .join("");
    const hook = t.getAttribute("data-part") ?? t.getAttribute("data-slot");
    const inApp = (o: string): boolean => /(^|@)plugins\/apps\//.test(o);
    const owners = ownersOf(t);
    const owner = owners[0] ?? null;
    const cs = getComputedStyle(t);
    const px: Record<string, number> = {};
    for (const p of r.props) {
      const v = cs.getPropertyValue(p);
      if (/^-?[\d.]+px$/.test(v)) px[p] = parseFloat(v);
    }
    return {
      el: `${t.tagName.toLowerCase()}${cls}${hook ? `[${hook}]` : ""}`,
      classes: [...t.classList].filter((c) => !c.includes(":")),
      root: ri,
      stamped: t.hasAttribute("data-ui-owner"),
      source: t.getAttribute("data-source"),
      owner,
      usedAt:
        owner === null || inApp(owner) ? null : (owners.find(inApp) ?? null),
      px,
    };
  });
  const values = roots.map((root) => {
    const cs = getComputedStyle(root);
    const probe = document.createElement("span");
    probe.style.display = "none";
    root.appendChild(probe);
    const out: Record<string, TokenValue> = {};
    try {
      for (const v of arg.vars) {
        const raw = cs.getPropertyValue(v).trim();
        if (raw === "") continue;
        if (CSS.supports("color", raw) && !/^currentcolor$/i.test(raw)) {
          out[v] = { color: kit.color(raw) };
        } else if (CSS.supports("padding-left", raw)) {
          probe.style.paddingLeft = raw;
          const px = getComputedStyle(probe).paddingLeft;
          out[v] = px.endsWith("px")
            ? { px: Math.round(parseFloat(px) * 100) / 100 }
            : { text: raw.toLowerCase() };
        } else out[v] = { text: raw.toLowerCase() };
      }
    } finally {
      probe.remove();
    }
    return out;
  });
  return { found, values };
}

/** Runs IN the frame: drops a mark attribute from every element carrying it. */
function unmarkInPage(attr: string): void {
  for (const el of document.querySelectorAll(`[${attr}]`))
    el.removeAttribute(attr);
}
