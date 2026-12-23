// Photographs a prototype mock beside the real app thing it declares it mocks,
// and diffs the two — so "does the app match the mockup?" comes back as a
// number, a heatmap and a picture instead of an eyeball.
//
// Usage:
//   ./equin run plugins/apps/plugins/prototypes/plugins/compare/e2e/compare-diff.ts \
//     --name <proto-id> [--width <px>] [--options <name>=<value>,…] [--scene <name>] [--out <prefix>] [--threshold 0.1] \
//     [--delta-e 5] [--fail-above <pct>] [--wait <ms>] [--color-scheme dark|light] [--headed] \
//     [--metrics <app>/e2e/<proto>.parts.json] [--metrics-tolerance px=0.5,de=3,weight=0,opacity=0.01] \
//     [--metrics-only] [--fail-on-metrics]
//
// The prototype names its counterpart itself, in its own
// `<meta name="mocks" content="<kind>:<ref>">` (`route:/agents`,
// `exhibit:task-draft/composer`). This script does not read that tag
// and does not know the kinds: it opens the prototype's canvas and adds the
// Real app frame — frame A (the mock) beside the Real app frame, which
// dispatches the declaration to whichever kind plugin handles it — and
// photographs the two frame screens the canvas publishes
// (`data-canvas-frame="A"`, and the frame whose `data-canvas-frame-kind` is
// this plugin's source id). So a new counterpart kind is comparable the day it
// is contributed, and what sits beside the mock is the app as THIS deploy
// renders it — never a second rendering that could drift.
//
// Both frames always share one size (the canvas's), set to 100% through the
// size & zoom chip so a pixel of the mock is a pixel of the app. --width picks
// the canvas size preset of that width when one has it; any other width (700)
// is Responsive with the browser window sized until the frames come out that
// wide, at the declared size's height. Without it the canvas stays at the size the
// prototype declares (`<meta name="prototype-viewport">`: a preset, or
// `window` — the default — photographed at Laptop, a headless run having no
// viewer's window); a `responsive` prototype is photographed at Responsive with
// the browser window sized so the frames come out at Laptop's size.
//
// --options picks the mock's variant (`theme=launch,palette=azure`) — the
// values its `<meta name="prototype-option">` lines declare; for a color
// option, a suggestion's name or a hex (`accent=#3b82f6`, quoted for the
// shell). Without it the
// mock is photographed at its authored defaults, which for a page carrying
// several directions is only one of them. The picks are the RUN's: the canvas
// opens with frame A on them as its own (the pane URL's `;variant=`, every
// option not named on its default), so the prototype's shared picks record —
// what a person or another run picks — is neither read nor written, and two
// runs on one mock never see each other's variant. A name or value the page
// does not declare refuses the run instead of photographing the default, and
// the mock's document is checked to show the picks before it is measured.
//
// --color-scheme dark|light puts both frames in that scheme: the real app
// forced to it whatever its colour-mode settings (`?color-scheme=`, nothing
// written), the mock through `prefers-color-scheme` — or, when the mock draws
// its scheme as an option (a choice offering dark and light, `theme: dark |
// light`), through that option, set by the run and checked like any pick. A
// scheme picked through --options alone forces the app to it too; the two
// naming different schemes refuse the run. Neither: the host OS appearance.
//
// Writes `<out>-mock.png`, `<out>-app.png`, `<out>-diff.png` (the mock in
// faint grey, every differing pixel red) and `<out>-side-by-side.png` (all
// three under captions — the one image to open). Logs the differing-pixel
// ratio and a coarse per-cell heatmap.
//
// The pixel diff is salient by construction — a surface one shade off passes
// it — so colour gets its own report: the dominant colours of each half and
// how far apart the matching ones are (ΔE), the mean colour of each region,
// and the luminance profile across rows and columns (a gradient the app
// painted flat). Named colours in the transcript, and `<out>-colors.png` with
// the swatches, the two region mosaics and the profiles. `--delta-e` sets the
// drift line (default 5; ~2 is just noticeable).
//
// --scene <name> opens the mock on one of the scenes its document declares
// (`<meta name="prototype-scene">`: a menu open, a popover, a step of a flow) —
// frame A's `;scene=`, checked on the mock's own location.hash before the
// capture. The app reaches the same state through the mapping's `appSetup`
// steps for that scene.
//
// --metrics <mapping> measures each mapped part in both documents (box,
// padding, gaps, type, radius, border, colours, shadow, opacity) and prints
// part · prop · mock · app · Δ · ok, writing `<out>-metrics.json` (see
// ./part-metrics.ts). --metrics-only skips the pixel and colour diff.
//
// A transcript tool by default: pass --fail-above <pct> to make a
// differing-pixel ratio above it a FAIL, and --fail-on-metrics to make any
// metric outside --metrics-tolerance one.
//
// Example:
//   ./equin run plugins/apps/plugins/prototypes/plugins/compare/e2e/compare-diff.ts \
//     --name proto-1786877040-3k6f --out /tmp/mist-panes

import { DEVICE_SIZES } from "@plugins/primitives/plugins/dom/plugins/device-sizes/core";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Frame, type Locator, type Page } from "playwright";
import {
  agentFetch,
  arg,
  flag,
  clearToasts,
  colorReport,
  colorReportText,
  detectOsColorScheme,
  diffImages,
  heatmapText,
  numArg,
  report,
  requireArg,
  targetNamespace,
  usage,
  withBrowser,
  type ColorScheme,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import { MAIN_WORKTREE_NAME } from "@plugins/infra/plugins/namespace/core";
import {
  describeOptionValues,
  protoIdKind,
  pickedColor,
  picksFromQuery,
  viewportRenderSize,
  HEADLESS_PRESET,
  type OptionPicks,
  type PrototypeMeta,
} from "@plugins/apps/plugins/prototypes/plugins/files/core";
import {
  canvasFrameSelector,
  PROTOTYPE_FRAME_KIND,
  type CanvasFrameStatus,
} from "@plugins/apps/plugins/prototypes/plugins/canvas/core";
import {
  addSource,
  dismiss,
  frameDoc,
  openCanvas,
  openSizeMenu,
  screen,
  setLayout,
} from "@plugins/apps/plugins/prototypes/plugins/canvas/e2e";
import {
  REAL_APP_LABEL,
  REAL_APP_SOURCE,
  type MappingSeed,
} from "@plugins/apps/plugins/prototypes/plugins/compare/core";
import {
  compareMetrics,
  coverageText,
  loadMapping,
  measureCoverage,
  runAppSetup,
  stepErrorReason,
  measureSide,
  metricsTableText,
  readTraces,
  tokenOwners,
  UNMAPPED_PARTS_SHOWN,
  shareText,
  unmappedPartsText,
  type Coverage,
  type CoveredKinds,
  type LoadedMapping,
  type MetricsScope,
} from "./part-metrics";
import { parseTolerance } from "./values";
import { areaOf, readAreasInPage } from "./areas";
import {
  measureCompared,
  measureText,
  unmeasuredAreas,
  type SideMeasure,
} from "./compared";
import {
  causesSummary,
  deltaSinceLast,
  metricsReportText,
  REPORT_VERSION,
  type PlacedRow,
  type PreviousRun,
} from "./report";
import type { UnmappedPart } from "./page-kit";
import {
  groupsAtDefaults,
  readThemeGroups,
  themeGroupsText,
  type GroupReading,
} from "./theme-groups";
import { prototypesDir } from "@plugins/apps/plugins/prototypes/data-dirs";
import { exploreViews, START_STATE, viewsText } from "./views";
import {
  backingProblem,
  citedIds,
  coveringDecision,
  coveringPairDecision,
  DECISION_KINDS,
  decisionsText,
  emptySighting,
  gateVerdict,
  isAbout,
  isAboutPair,
  judge,
  pairInScope,
  type Decision,
  type RefFacts,
  type Sighting,
  type Undecided,
} from "./decisions";
import { readRefFacts } from "./decision-refs";
import { readTree, type ElementTree, type PinSelector } from "./tree";
import { cropSheet, type CropRow } from "./crops";
import {
  judgePairs,
  partName,
  rollUp,
  rollUpLines,
  verdictText,
  type Aspect,
  type PairVerdict,
} from "./verdicts";
import {
  aspectsMeasured,
  pairDifferences,
  type PairDifference,
} from "./pair-differences";
import {
  attachReads,
  changesOf,
  isReplaced,
  openEntries,
  openItems,
  openItemsText,
  traceRequests,
  type OpenDiff,
} from "./open-items";
import {
  matchText,
  matchTrees,
  nodeText,
  type Correction,
  type How,
} from "./matcher";
import { MappingSchema } from "./part-metrics";
import { runEachFromBaseline } from "./state-runs";
import {
  joinAppPath,
  type AppPath,
} from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import { servedMainRoot } from "@plugins/infra/plugins/git/plugins/main-slots/core";
import { getMainRepoRoot } from "@plugins/infra/plugins/spawn/core";
import { readCallSites, readPartCatalog } from "./call-sites";
import { gapRefusal, unknownTried, type GapFacts } from "./gap-claims";
import { REPO_ROOT } from "@plugins/infra/plugins/paths/plugins/repo-root/core";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";

export const e2e = {
  kind: "tool",
  target: "build",
  // A mapping's seeds write the deploy's data before a state opens.
  writes: true,
  run: {
    manual: ["arguments"],
    why: "Needs --name of the prototype to diff against its app counterpart.",
  },
} satisfies E2eScript;

const USAGE =
  "--name <proto-id> is required — the prototype folder's minted id (`./equin prototype list` prints them)";
const name = requireArg("name", USAGE);
if (!protoIdKind.is(name)) {
  usage(
    `--name ${name} is not a prototype id (proto-<seconds>-<4 chars>); ${USAGE}`,
  );
}
const width = arg("width") === undefined ? undefined : numArg("width", 0);
const out = arg("out", "/tmp/prototype-compare");
const threshold = numArg("threshold", 0.1);
const failAbove =
  arg("fail-above") === undefined ? undefined : numArg("fail-above", 0);
const deltaE = numArg("delta-e", 5);
const waitMs = numArg("wait", 3000);
const schemeArg = arg("color-scheme") as ColorScheme | undefined;
if (schemeArg !== undefined && !["dark", "light"].includes(schemeArg))
  usage(`--color-scheme takes dark or light, not "${schemeArg}"`);
const metricsPath = arg("metrics");
const metricsTolerance = parseTolerance(arg("metrics-tolerance"));
const metricsOnly = flag("metrics-only");
const failOnMetrics = flag("fail-on-metrics");
/** Append an `open` decision for every differing aspect no decision covers to the mapping file (the run measuring every view). */
const addOpenDecisions = flag("add-open-decisions");
if (addOpenDecisions && arg("metrics") === undefined)
  usage("--add-open-decisions needs --metrics <file.parts.json>");
if (metricsPath === undefined && (metricsOnly || failOnMetrics)) {
  usage("--metrics-only / --fail-on-metrics need --metrics <file.parts.json>");
}

/** Room around the two frames at a preset size: the app chrome and the board. */
const CHROME = { width: 720, height: 360 };

/**
 * The prototype's metadata, read the way the gallery reads it. Settled BEFORE
 * the browser launches: a prototype that mocks nothing has no counterpart half
 * to photograph, and that is a refusal to print, not a spinner to wait on.
 */
async function readMeta(): Promise<PrototypeMeta> {
  const res = await agentFetch("/api/prototypes");
  if (!res.ok) throw new Error(`GET /api/prototypes → ${res.status}`);
  const rows = (await res.json()) as PrototypeMeta[];
  const meta = rows.find((p) => p.name === name);
  if (!meta) {
    usage(
      `no prototype "${name}" on this deploy (${rows.length} listed — \`./equin prototype list\`)`,
    );
  }
  return meta;
}

const meta = await readMeta();
const decl = meta.mocks;
if (decl.kind !== "declared") {
  usage(
    decl.kind === "none"
      ? `"${meta.title}" (${name}) declares no counterpart — nothing to compare it against.\n` +
          `  Declare the real thing it mocks: one line in the <head> of\n` +
          `    ${prototypesDir.path}/${name}/index.html\n` +
          `  of the form\n` +
          `    <meta name="mocks" content="<kind>:<ref>" />\n` +
          `  The kinds and an example of each are in prototypes/CLAUDE.md § Metadata (\`mocks\`) —\n` +
          `  an app screen is its in-app path (the path the app's own URL shows after the namespace).\n` +
          `  Opening the prototype in the Prototypes app and choosing Compare with Real app lists\n` +
          `  the kinds this worktree knows, and its launch popover can declare it for you.\n` +
          `  The file is outside git: save it and rerun, no build needed.`
      : `"${meta.title}" (${name}) has a malformed mocks declaration: ${decl.raw} — ${decl.reason}`,
  );
}

/**
 * `--options theme=launch,palette=azure` → picks, judged against the options
 * the page declares by the same rule the server applies to a frame URL's query:
 * an undeclared name or value refuses the run rather than photographing the
 * default and calling it the variant.
 */
function readPicks(): OptionPicks {
  const raw = arg("options");
  if (raw === undefined) return {};
  const declared =
    meta.options.length === 0
      ? "it declares none"
      : meta.options
          .map((o) => `${o.name}: ${describeOptionValues(o)}`)
          .join("; ");
  const search = new URLSearchParams();
  for (const pair of raw.split(",")) {
    const [key, value, ...rest] = pair.split("=");
    if (!key || value === undefined || rest.length > 0) {
      usage(
        `--options expects <name>=<value>,… — got "${pair}" (${meta.title} ${declared})`,
      );
    }
    search.append(key.trim(), value.trim());
  }
  const result = picksFromQuery(meta.options, search);
  if (!result.ok) usage(`--options: ${result.reason}`);
  return result.picks;
}

const SCHEMES: readonly ColorScheme[] = ["dark", "light"];
const isScheme = (v: string | undefined): v is ColorScheme =>
  v !== undefined && (SCHEMES as readonly string[]).includes(v);

/**
 * The run's ONE scheme decision, for both frames. A mock whose own option
 * draws its scheme (a choice offering `dark` and `light`, e.g. `theme: dark |
 * light`) ignores `prefers-color-scheme`, so a scheme given one way must be
 * the scheme drawn the other: `--color-scheme` sets that option, a scheme
 * picked through `--options` alone sets `--color-scheme`, and the two naming
 * different schemes refuse the run. Neither given: the host OS appearance,
 * the option set to it and the app left on the user's own settings.
 * `forced` is what the real app is forced to (`?color-scheme=`); undefined
 * keeps its colour-mode settings.
 */
function decideScheme(raw: OptionPicks): {
  scheme: ColorScheme;
  forced: ColorScheme | undefined;
  picks: OptionPicks;
  option: string | null;
} {
  const options = meta.options.filter(
    (o) => o.kind === "choice" && SCHEMES.every((v) => o.values.includes(v)),
  );
  if (options.length > 1) {
    // Which is the page's scheme is a guess: only a run asking for a scheme is refused.
    if (schemeArg === undefined) {
      return {
        scheme: detectOsColorScheme(),
        forced: undefined,
        picks: raw,
        option: null,
      };
    }
    usage(
      `${meta.title} declares ${options.length} options that each draw dark and light (${options
        .map((o) => o.name)
        .join(
          ", ",
        )}) — which one --color-scheme sets is ambiguous; pick them with --options and drop --color-scheme`,
    );
  }
  const option = options[0]?.name ?? null;
  const picked = option === null ? undefined : raw[option];
  if (schemeArg !== undefined && picked !== undefined && picked !== schemeArg) {
    usage(
      `--color-scheme ${schemeArg} conflicts with --options ${option}=${picked}: the mock draws its scheme through its "${option}" option, so the two would measure the mock and the app in different schemes — drop one (--color-scheme alone sets ${option})`,
    );
  }
  const forced = schemeArg ?? (isScheme(picked) ? picked : undefined);
  const scheme = forced ?? detectOsColorScheme();
  if (option === null || (picked !== undefined && !isScheme(picked))) {
    return { scheme, forced, picks: raw, option };
  }
  return { scheme, forced, picks: { ...raw, [option]: scheme }, option };
}

const {
  scheme: colorScheme,
  forced: forcedScheme,
  picks,
  option: schemeOption,
} = decideScheme(readPicks());

type Scene = PrototypeMeta["scenes"][number];

if (meta.scenes.some((s) => s.name === START_STATE)) {
  usage(
    `${meta.title} declares a scene named "${START_STATE}" — the run's name for the page with no scene; rename that scene`,
  );
}

/** `--scene menu`: a scene the page declares, or `start` (the page with no scene) — else a refusal naming them. */
function readScene(): { name: string; scene: Scene | null } | null {
  const raw = arg("scene");
  if (raw === undefined) return null;
  if (raw === START_STATE) return { name: START_STATE, scene: null };
  const found = meta.scenes.find((s) => s.name === raw);
  if (!found) {
    usage(
      `--scene ${raw}: ${meta.title} declares ${START_STATE} and ${
        meta.scenes.length === 0
          ? "no scenes"
          : `the scenes ${meta.scenes.map((s) => s.name).join(", ")}`
      }`,
    );
  }
  return { name: found.name, scene: found };
}

const onlyScene = readScene();

/**
 * One declared state of the mock the run opens: the start (no scene) or a
 * scene. A run with --scene opens that one; without, every declared state —
 * a mock that draws several views is measured on each, never on its default
 * alone.
 */
interface RunState {
  name: string;
  scene: Scene | null;
  /** This state's file prefix: `<out>` alone when the run opens one state. */
  out: string;
  mapping: LoadedMapping | undefined;
}

// Validated before the browser launches: an unknown part, an undeclared `when`
// option or a mapping for another prototype refuses the run outright.
const declaredStates: { name: string; scene: Scene | null }[] = [
  { name: START_STATE, scene: null },
  ...meta.scenes.map((s) => ({ name: s.name, scene: s })),
];
const loadFor = (state: string | null): LoadedMapping | undefined =>
  metricsPath === undefined
    ? undefined
    : loadMapping(
        metricsPath,
        name,
        meta.options,
        picks,
        declaredStates.map((s) => s.name),
        state,
      );
const mapping0All = loadFor(START_STATE);
/** Every decision in the mapping, whatever its picks and state. */
const allDecisions: readonly Decision[] = mapping0All?.allDecisions ?? [];
/** What main's database says about the tasks, decisions and conversations they cite. */
const refFacts: RefFacts | null =
  allDecisions.length > 0 ? await readRefFacts(citedIds(allDecisions)) : null;
/** Why each decision's backing does not hold (absent: it holds). */
const backing = new Map(
  allDecisions.flatMap((d) => {
    const why = refFacts === null ? null : backingProblem(d, refFacts);
    return why === null ? [] : [[d.at, why] as const];
  }),
);
/** A decision whose task, or the user's answer or words, backs it (or an open item): it covers what it targets. */
const covers = (d: Decision): boolean => !backing.has(d.at);
/** What the run saw of each decision, by its `at`. */
const sightings = new Map<string, Sighting>(
  allDecisions.map((d) => [d.at, emptySighting()]),
);
const sighting = (d: Decision): Sighting => {
  const x = sightings.get(d.at);
  if (!x) throw new Error(`no sighting slot for ${d.at}`);
  return x;
};
/** What the run left undecided, summed over its states. */
const undecided: Undecided = {
  values: 0,
  differences: 0,
  mockParts: 0,
  appParts: 0,
  tokenGroups: 0,
  unpaired: 0,
  pairAspects: 0,
  views: [],
};
/**
 * Every differing aspect of a paired element nobody decided — no decision
 * covers it, or only an `open` entry does — with what would fix it, over the
 * run's states: the open items, and the entries to paste.
 */
const openPairs: OpenDiff[] = [];
/** The differences a `primitive-gap` decision covers, traced like the open ones: the claim is held against them at the close (./gap-claims.ts). */
const gapPairs: (TracedPair & { open: OpenDiff })[] = [];
/** Every pair decision of the mapping that holds each (`decisions.3`), whichever covers it first. */
const decisionsHolding = new Map<OpenDiff, readonly string[]>();

/**
 * Declared states another mapping of this prototype measures: that mapping
 * must exist, map this prototype and neither hand them off nor decide them
 * away itself — else nobody measures them.
 */
function checkMeasuredElsewhere(): string[] {
  const problems: string[] = [];
  for (const m of mapping0All?.measuredElsewhere ?? []) {
    const path = `${REPO_ROOT}/${m.mapping}`;
    if (!existsSync(path)) {
      problems.push(`${m.scene}: ${m.mapping} does not exist`);
      continue;
    }
    const other = MappingSchema.safeParse(
      JSON.parse(readFileSync(path, "utf8")),
    );
    if (!other.success) {
      problems.push(`${m.scene}: ${m.mapping} is not a parts mapping`);
      continue;
    }
    if (other.data.proto !== name) {
      problems.push(
        `${m.scene}: ${m.mapping} maps ${other.data.proto}, not ${name}`,
      );
      continue;
    }
    if (
      (other.data.measuredElsewhere ?? []).some((x) =>
        x.scenes.includes(m.scene),
      )
    ) {
      problems.push(`${m.scene}: ${m.mapping} hands it off too`);
    }
    if (
      (other.data.decisions ?? []).some(
        (d) =>
          d.on === "view" &&
          (d.scene === m.scene || (d.scenes ?? []).includes(m.scene)),
      )
    ) {
      problems.push(`${m.scene}: ${m.mapping} decides it away instead`);
    }
  }
  return problems;
}
const elsewhereProblems = checkMeasuredElsewhere();

/** The declared states the mapping does not open here: decided views, and views another mapping measures. */
const skipped = new Map<string, string>([
  ...(mapping0All?.measuredElsewhere ?? []).map((m): [string, string] => [
    m.scene,
    `measured by ${m.mapping}`,
  ]),
  ...(mapping0All?.decisions ?? []).flatMap((d) =>
    d.target.on === "view"
      ? d.target.scenes.map((v): [string, string] => [
          v,
          `${d.at}, ${DECISION_KINDS[d.kind].label}: ${d.reason}`,
        ])
      : [],
  ),
]);
const wanted = onlyScene
  ? [onlyScene]
  : declaredStates.filter((s) => !skipped.has(s.name));
const states: RunState[] = wanted.map((s) => ({
  ...s,
  out: wanted.length === 1 ? out : `${out}-${s.name}`,
  mapping: loadFor(s.name),
}));
if (states.length === 0) {
  usage(
    `the mapping skips every declared state (${[...skipped.keys()].join(", ")}) — nothing to compare`,
  );
}
// Seeds write the deploy's data: refused before the browser launches unless
// the run targets a worktree deploy (targetNamespace refuses a host that is no
// gateway namespace — a public site — and main's data is the user's).
if (states.some((s) => (s.mapping?.seeds.length ?? 0) > 0)) {
  const ns = String(targetNamespace());
  if (ns === MAIN_WORKTREE_NAME) {
    usage(
      `the mapping seeds data before some states (its "seeds"), and this run targets main, whose data is the user's — run it against this checkout's build (drop --url), or pass --scene for a state no seed applies to`,
    );
  }
}
/** Declared states neither run nor skipped by the mapping: views nobody measured. */
const notRun = declaredStates.filter(
  (s) => !states.some((x) => x.name === s.name) && !skipped.has(s.name),
);

console.log(`prototype:    ${meta.title} (${name})`);
console.log(`mocks:        ${decl.tag}:${decl.ref}`);
console.log(
  `options:      ${
    meta.options
      .map((o) => `${o.name}=${picks[o.name] ?? `${o.default} (default)`}`)
      .join(", ") || "none declared"
  }`,
);
console.log(
  `states:       ${states
    .map((s) => (s.scene ? `${s.name} (${s.scene.fragment})` : s.name))
    .join(", ")}${
    skipped.size > 0
      ? `; skipped by the mapping: ${[...skipped.keys()].join(", ")}`
      : ""
  }`,
);
console.log(
  `color-scheme: ${colorScheme}${
    forcedScheme === undefined
      ? " (the host OS; the app on its own settings)"
      : ""
  }${
    schemeOption === null
      ? " — the mock through prefers-color-scheme"
      : picks[schemeOption] === colorScheme
        ? ` — the mock through its ${schemeOption} option (checked on its document)`
        : ` — the mock on ${schemeOption}=${picks[schemeOption]}, not a scheme`
  }`,
);

/** A verdict line, named by its state when the run opens several. */
const tag = (st: RunState, text: string): string =>
  states.length > 1 ? `[${st.name}] ${text}` : text;

/** The counterpart's declaration, as the diff's caption names it. */
const counterpartName = `${decl.tag}:${decl.ref}`;

/** The mock: frame A, the prototype. */
const mockSelector = (status?: CanvasFrameStatus) =>
  canvasFrameSelector({ letter: "A", kind: PROTOTYPE_FRAME_KIND, status });
/** The counterpart: the frame compare's Real app source contributes. */
const appSelector = (status?: CanvasFrameStatus) =>
  canvasFrameSelector({ kind: REAL_APP_SOURCE, status });

/** Pick a size row (a preset's name, or `Responsive`), and set the zoom to 100%. */
async function pickSizeAtActual(page: Page, size: string): Promise<void> {
  // A toast (a slow-op notice on a loaded host) sits over the canvas's size
  // chip in the bottom-right corner and swallows the click.
  await clearToasts(page);
  await openSizeMenu(page);
  // The row whose name IS the preset's — a prefix would also take "Phone
  // landscape" for "Phone" (the row's accessible name runs on into its size).
  await page
    .getByRole("radio")
    .filter({ has: page.getByText(size, { exact: true }) })
    .click();
  await page.getByRole("button", { name: "Actual size" }).click();
  await dismiss(page);
}

/** Frame A's logical page size (its iframe's own box). */
async function mockSize(page: Page): Promise<{ w: number; h: number }> {
  const doc = await frameDoc(page, meta, "A");
  if (!doc) throw new Error("frame A has no document");
  return { w: doc.width, h: doc.height };
}

/**
 * Responsive at 100%: each frame IS its share of the canvas, in page pixels.
 * Grow or shrink the window by twice the difference (two frames share the
 * width) until the frames come out at `want` — the chrome around them is
 * measured, never assumed.
 */
async function sizeWindowTo(
  page: Page,
  want: { w: number; h: number },
): Promise<void> {
  for (let i = 0; i < 4; i++) {
    const got = await mockSize(page);
    if (got.w === want.w && got.h === want.h) return;
    const vp = page.viewportSize();
    if (!vp) throw new Error("no viewport");
    await page.setViewportSize({
      width: vp.width + 2 * (want.w - got.w),
      height: vp.height + (want.h - got.h),
    });
    await page.waitForTimeout(300);
  }
}

/** Every frame on the page has finished loading, then the settle pause. */
async function settle(page: Page): Promise<void> {
  await Promise.all(page.frames().map((f) => f.waitForLoadState("load")));
  await page.waitForTimeout(waitMs);
  // A frame attached during the pause (the app frame boots its own SPA) gets
  // its own load wait, so the capture is never of a half-painted document.
  await Promise.all(page.frames().map((f) => f.waitForLoadState("load")));
}

/**
 * What each declared option shows in frame A's document now, beside what the
 * run wants: a choice's `<html data-*>`, a color's computed `--<name>`. A
 * picked option wants its pick; an unpicked one its default (printed
 * `(default)` in the header) — an absent attribute is a choice's default as
 * the author wrote it, and any other value means frame A is not on the run's
 * own variant (the run then fails the state rather than measure and label
 * it as what it asked for). Colors compare as the page parses them (a 2d canvas's fillStyle,
 * nothing written to the mock's DOM), so `#3B82F6`, `#3b82f6` and
 * `rgb(59 130 246)` are one.
 */
async function shownPicks(page: Page): Promise<
  {
    name: string;
    /** As the page spells it; null when not set. */
    shown: string | null;
    wanted: string;
    matches: boolean;
  }[]
> {
  const wanted = meta.options.map((o) => ({
    name: o.name,
    color: o.kind === "color",
    wanted:
      o.kind === "color" ? pickedColor(o, picks) : (picks[o.name] ?? o.default),
    // Picked or not, a choice on its default may be spelled by no attribute.
    absentIsWanted:
      o.kind === "choice" && (picks[o.name] ?? o.default) === o.default,
  }));
  const frame = await iframeIn(screen(page, "A"));
  if (!frame) {
    return wanted.map((w) => ({ ...w, shown: null, matches: false }));
  }
  const read = await frame.evaluate((rows) => {
    const ctx = document.createElement("canvas").getContext("2d");
    if (!ctx) throw new Error("no 2d canvas to read colors with");
    // A color as the page spells it once parsed; one that does not parse
    // keeps the previous fill, so it reads differently after black and white.
    const resolve = (c: string): string => {
      ctx.fillStyle = "#000";
      ctx.fillStyle = c;
      const onBlack = String(ctx.fillStyle);
      ctx.fillStyle = "#fff";
      ctx.fillStyle = c;
      return onBlack === String(ctx.fillStyle) ? onBlack : `invalid: ${c}`;
    };
    return rows.map((r) => {
      if (!r.color) {
        const shown = document.documentElement.getAttribute(`data-${r.name}`);
        return {
          shown,
          matches: shown === r.wanted || (r.absentIsWanted && shown === null),
        };
      }
      const shown = getComputedStyle(document.documentElement)
        .getPropertyValue(`--${r.name}`)
        .trim();
      return {
        shown: shown === "" ? null : shown,
        matches: shown !== "" && resolve(shown) === resolve(r.wanted),
      };
    });
  }, wanted);
  return wanted.map((w, i) => ({
    name: w.name,
    wanted: w.wanted,
    shown: read[i]?.shown ?? null,
    matches: read[i]?.matches ?? false,
  }));
}

/** A frame screen's live iframe, as a Playwright Frame; null when it draws inline. */
async function iframeIn(loc: Locator): Promise<Frame | null> {
  const iframe = loc.locator("iframe:not([aria-hidden])");
  const n = await iframe.count();
  if (n === 0) return null;
  if (n > 1) throw new Error(`${n} live iframes in one frame screen`);
  const handle = await iframe.elementHandle();
  const frame = handle ? await handle.contentFrame() : null;
  if (!frame) throw new Error("the frame's iframe has no document");
  return frame;
}

/** The counterpart's measuring scope: its iframe, or the frame screen for an inline exhibit. */
async function appMetricsScope(page: Page): Promise<MetricsScope> {
  const appFrame = await iframeIn(page.locator(appSelector("found")));
  return appFrame
    ? { frame: appFrame, root: null }
    : { frame: page.mainFrame(), root: appSelector("found") };
}

/** Each seed module, loaded once (by path: the mapping names it) and shape-checked. */
const seedModules = new Map<string, Promise<MappingSeed>>();
function loadSeed(module: string): Promise<MappingSeed> {
  let p = seedModules.get(module);
  if (p === undefined) {
    p = (async () => {
      const mod = (await import(join(REPO_ROOT, module))) as {
        default?: Partial<MappingSeed>;
      };
      const seed = mod.default;
      if (
        seed === undefined ||
        typeof seed.what !== "string" ||
        typeof seed.run !== "function"
      ) {
        throw new Error(
          `${module} does not default-export a MappingSeed ({ what, run } satisfies MappingSeed, from prototypes/compare's core)`,
        );
      }
      return seed as MappingSeed;
    })();
    seedModules.set(module, p);
  }
  return p;
}

/**
 * The mapping's seeds for this state, run in order before its session opens,
 * so the app loads on the data the state needs. A seed that throws fails the
 * state unmeasured — never a measurement of a scene missing its data.
 */
async function runSeeds(
  r: ReturnType<typeof report>,
  st: RunState,
): Promise<"done" | "failed"> {
  for (const step of st.mapping?.seeds ?? []) {
    try {
      const seed = await loadSeed(step.module);
      const left = await seed.run({ state: st.name });
      console.log(`${tag(st, "")}seed: ${seed.what} — ${left} (${step.note})`);
    } catch (err) {
      r.fail(
        tag(st, `the mapping's seed ${step.module} runs`),
        stepErrorReason(err),
      );
      return "failed";
    }
  }
  return "done";
}

/** The mapping's appSetup clicks for these picks, made in the app before measuring and capturing. */
async function runSetup(
  page: Page,
  r: ReturnType<typeof report>,
  st: RunState,
): Promise<"done" | "failed"> {
  const mapping = st.mapping;
  if (!mapping || mapping.appSetup.length === 0) return "done";
  const outcome = await runAppSetup(
    page,
    await appMetricsScope(page),
    mapping.appSetup,
  );
  if (outcome.kind === "failed") {
    r.fail(
      tag(st, "every app setup step reaches its state"),
      `${outcome.step}: ${outcome.reason}`,
    );
    return "failed";
  }
  return "done";
}

/** Each matched state's area roll-up lines, for the closing block. */
const areaVerdicts: { state: string; lines: string[] }[] = [];

/** Each measured state's raw count of values off, for the closing line. */
const rawCounts: { state: string; off: number; total: number }[] = [];

/**
 * What each measured state leaves off the mock — its unmeasured parts and the
 * parts its open items (not decided) take out — gathered for the run's
 * closing "account for" block: the list a report must cover, one line per
 * part.
 */
const accountFor: {
  state: string;
  parts: UnmappedPart[];
  open: { selector: string; at: string; reason: string; count: number }[];
  /** Token groups the view reads that the app's theme sets nothing of. */
  atDefaults: GroupReading[];
  /** The matcher's leftovers no decision covers: what the mock draws and the app not, and the reverse. */
  unpaired?: { missing: string[]; extra: string[] };
}[] = [];

/**
 * The closing block: per state, every part the run left off the mock — the
 * unmeasured ones (largest first) and the open items (not decided) with their
 * reasons. A coverage failure listed kinds; agents stopped on it anyway, and
 * their worst misses were in parts they never mapped. This names the parts.
 */
function accountForText(): string | null {
  const open = accountFor.filter(
    (a) =>
      a.parts.length > 0 ||
      a.atDefaults.length > 0 ||
      a.open.some((l) => l.count > 0) ||
      (a.unpaired?.missing.length ?? 0) + (a.unpaired?.extra.length ?? 0) > 0,
  );
  if (open.length === 0) return null;
  const out = [
    metricsPath === undefined
      ? "left off the mock — no --metrics mapping, so nothing below can be decided: write one (<app>/e2e/<proto>.parts.json), its pins, entries and decisions covering each part:"
      : "left off the mock — pair or map each part, or decide it in the mapping's decisions; the report lists every one (part, values, decision):",
  ];
  for (const a of open) {
    out.push(`  [${a.state}]`);
    if (a.parts.length > 0) {
      out.push(...unmappedPartsText(a.parts, UNMAPPED_PARTS_SHOWN));
    }
    for (const l of a.open) {
      if (l.count === 0) continue;
      out.push(`    OPEN ${l.selector} ×${l.count} — ${l.at}: ${l.reason}`);
    }
    for (const m of a.unpaired?.missing ?? [])
      out.push(`    MISSING in the app: ${m}`);
    for (const x of a.unpaired?.extra ?? [])
      out.push(`    EXTRA in the app: ${x}`);
    for (const g of a.atDefaults) {
      out.push(
        `    THEME AT DEFAULTS: token group ${g.group}, read by ${g.readBy} element(s) here — set it from the mock (${g.file}), or decide it (on: token-group)`,
      );
    }
  }
  return out.join("\n");
}

/** A state's line in the closing block, made the first time a pass has something for it. */
function accountEntry(state: string): (typeof accountFor)[number] {
  let entry = accountFor.find((a) => a.state === state);
  if (entry === undefined) {
    entry = { state, parts: [], open: [], atDefaults: [] };
    accountFor.push(entry);
  }
  return entry;
}

/** The kinds each side's measuring passes read, for the coverage pass: null with no mapping. */
type SidesCovered = { mock: CoveredKinds; app: CoveredKinds } | null;

/** What the matcher's pairs compared on each side, beside the tree it read. */
type SidesMatched = Record<
  "mock" | "app",
  { measure: SideMeasure; tree: ElementTree }
>;

/**
 * The part-metrics pass: both documents measured per mapping entry, the table
 * printed, `<out>-metrics.json` written. A selector matching nothing on either
 * side fails the run — a mapping row that measures nothing would pass forever
 * — but the other parts are still measured and printed: a part the app does
 * not draw (a slider it put behind an icon) is one difference among others,
 * not a reason to hide them.
 */
async function runMetrics(
  page: Page,
  r: ReturnType<typeof report>,
  size: { w: number; h: number },
  st: RunState,
): Promise<SidesCovered> {
  const metricTargets = st.mapping?.targets;
  const out = st.out;
  if (!metricTargets) return null;
  const mockFrame = await iframeIn(screen(page, "A"));
  if (!mockFrame) throw new Error("frame A (the mock) has no live iframe");
  const mockScope: MetricsScope = { frame: mockFrame, root: null };
  const appScope = await appMetricsScope(page);

  // The mock's areas, read before the hover pass scrolls a hovered part into
  // view: the resting parts are placed in them at the scroll they were
  // measured at.
  const areas = await mockFrame.evaluate(readAreasInPage);
  const mock = await measureSide(page, mockScope, "mock", metricTargets);
  const app = await measureSide(page, appScope, "app", metricTargets);
  const missing = [...mock.missing, ...app.missing];
  if (missing.length > 0) {
    r.fail(
      tag(st, "every mapped part matches an element on both sides"),
      missing
        .map(
          (m) =>
            `${m.side} ${m.key}: ${m.selector}${m.nth ? ` (nth ${m.nth})` : ""} — ${m.reason}`,
        )
        .join("; "),
    );
  }
  const rows = compareMetrics(
    metricTargets,
    mock.values,
    app.values,
    metricsTolerance,
  );
  const unread = rows.filter((row) => row.unread);
  // Each row placed in the mock's area its part sits in (its own box; a
  // drawn child's, its part's).
  const placed: PlacedRow[] = rows.map((row) => {
    // A drawn child's row (`<key> › <n> <child>`) is placed by its part.
    const part = metricTargets.find(
      (t) => row.key === t.key || row.key.startsWith(`${t.key} › `),
    );
    const v =
      part === undefined ? undefined : mock.values.get(part.key)?.values;
    const box =
      v === undefined
        ? null
        : {
            x: Number(v.x),
            y: Number(v.y),
            width: Number(v.width),
            height: Number(v.height),
          };
    return { ...row, area: areaOf(box, areas) };
  });
  // Each off row's decision, and what each decision applying here saw.
  // A decision is seen in a state once its target is measured there: values
  // here, parts in the coverage pass, token groups once the theme is read.
  const here = st.mapping?.decisions ?? [];
  const valueDecisions = here.filter((d) => d.target.on === "value");
  for (const d of valueDecisions) sighting(d).states.push(st.name);
  for (const d of valueDecisions) {
    const t = d.target;
    if (t.on !== "value") continue;
    for (const row of rows)
      if (isAbout(t, row)) sighting(d).rows.push({ state: st.name, row });
  }
  const usableValues = valueDecisions.filter(covers);
  for (const row of placed) {
    const d = coveringDecision(row, usableValues);
    if (d !== null) row.decidedBy = { at: d.at, kind: d.kind };
  }
  const off = placed.filter((row) => !row.ok && !row.unread);
  const undecidedOff = off.filter((row) => row.decidedBy === undefined);
  undecided.values += undecidedOff.length;
  undecided.differences += new Set(
    undecidedOff.map((r) => `${r.prop}\u0000${r.mock}\u0000${r.app}`),
  ).size;
  const tol = Object.entries(metricsTolerance)
    .map(([k, v]) => `${k}=${v}`)
    .join(",");
  const path = `${out}-metrics.json`;
  const tablePath = `${out}-metrics.txt`;
  const previous: PreviousRun | null = existsSync(path)
    ? (JSON.parse(readFileSync(path, "utf8")) as PreviousRun)
    : null;
  const sceneName = st.scene?.name ?? null;
  const delta = deltaSinceLast(previous, {
    proto: name,
    tolerance: { ...metricsTolerance },
    scene: sceneName,
    picks,
    size,
    rows,
  });
  // The full table is a file: printed, the one real difference drowned
  // among hundreds of rows sharing a few causes.
  writeFileSync(
    tablePath,
    `part metrics (${metricTargets.length} parts, ${rows.length} values, tolerance ${tol}):\n${metricsTableText(rows)}\n`,
  );
  console.log(
    `part metrics (${metricTargets.length} parts, ${rows.length} values, tolerance ${tol}${
      unread.length > 0
        ? `, ${unread.length} not readable on one side — the ? rows of the table`
        : ""
    }):`,
  );
  console.log(
    metricsReportText({
      rows: placed,
      total: rows.length,
      delta,
      areaOrder: [...new Set(areas.map((a) => a.name))],
      tableFile: tablePath,
    }),
  );
  rawCounts.push({ state: st.name, off: off.length, total: rows.length });
  writeFileSync(
    path,
    JSON.stringify(
      {
        reportVersion: REPORT_VERSION,
        at: new Date().toISOString(),
        proto: name,
        scene: sceneName,
        size,
        picks,
        tolerance: metricsTolerance,
        off: off.length,
        unread: unread.length,
        areas,
        rows: placed,
      },
      null,
      2,
    ) + "\n",
  );
  console.log(`wrote ${path}, ${tablePath}`);
  if (failOnMetrics) {
    r.ok(
      tag(st, "every value off is decided"),
      undecidedOff.length === 0,
      `${undecidedOff.length} values off, not decided: ${causesSummary(undecidedOff)}`,
    );
  } else if (off.length > 0) {
    r.note(
      `${tag(st, "")}${off.length} part metrics off (${undecidedOff.length} not decided) — pass --fail-on-metrics to make it a verdict`,
    );
  }
  if (unread.length > 0) {
    // Not counted off and not counted ok: what neither side's DOM says (an
    // unnamed svg's glyph) is named in the verdict, never passed silently.
    r.note(
      `${tag(st, "")}${unread.length} values not readable, so not judged: ${unread
        .slice(0, 12)
        .map((row) => `${row.key} ${row.prop}`)
        .join("; ")}${unread.length > 12 ? " …" : ""}`,
    );
  }
  return { mock: mock.covered, app: app.covered };
}

/**
 * What the run did NOT measure, said every run: every visible element kind
 * neither the matcher's pairs nor a mapping entry compared, by area, the sample
 * content the mapping left out and why, what no selector can reach, the hover
 * states not measured hovered, and the scenes this run did not open. Under
 * --fail-on-metrics an unmeasured kind is a FAIL: "N of N values match" over
 * a list the implementer chose is not a verdict on the mock.
 */
async function runCoverage(
  page: Page,
  r: ReturnType<typeof report>,
  st: RunState,
  covered: SidesCovered,
  matched: SidesMatched,
): Promise<void> {
  const mapping = st.mapping;
  const out = st.out;
  const mockFrame = await iframeIn(screen(page, "A"));
  if (!mockFrame) throw new Error("frame A (the mock) has no live iframe");
  const sample = mapping?.sampleContent ?? [];
  // What one side draws alone, as the decisions applying here say: a
  // decided one (backed) or an open one leaves that side's coverage; one
  // whose backing fails covers nothing, so its part is still unmeasured.
  const sideDecisions = (side: "mock" | "app"): Decision[] =>
    (mapping?.decisions ?? []).filter((d) => d.target.on === side && covers(d));
  const selectorOf = (d: Decision): string =>
    d.target.on === "mock" || d.target.on === "app" ? d.target.selector : "";
  const split = (side: "mock" | "app") => {
    const ds = sideDecisions(side);
    return {
      ds,
      decided: ds.filter((d) => d.kind !== "open").map(selectorOf),
      open: ds.filter((d) => d.kind === "open").map(selectorOf),
      notes: ds.map((d): [string, string] => [
        selectorOf(d),
        `${d.at}, ${DECISION_KINDS[d.kind].label}${d.task ? ` (${d.task})` : d.decision ? ` (${d.decision})` : ""}: ${d.reason}`,
      ]),
    };
  };
  const mockSide = split("mock");
  const appSide = split("app");
  const mock = await measureCoverage(
    { frame: mockFrame, root: null },
    "mock",
    covered?.mock ?? null,
    matched.mock.measure,
    sample.map((s) => s.mock),
    mockSide.decided,
    mockSide.open,
  );
  const app = await measureCoverage(
    await appMetricsScope(page),
    "app",
    covered?.app ?? null,
    matched.app.measure,
    sample.flatMap((s) => (s.app === undefined ? [] : [s.app])),
    appSide.decided,
    appSide.open,
  );
  const countOf = (c: Coverage, selector: string): number =>
    [...c.sideOnly, ...c.openSideOnly]
      .filter((x) => x.selector === selector)
      .reduce((n, x) => Math.max(n, x.count), 0);
  for (const d of (mapping?.decisions ?? []).filter(
    (x) => x.target.on === "mock" || x.target.on === "app",
  ))
    sighting(d).states.push(st.name);
  for (const d of mockSide.ds)
    sighting(d).matched += countOf(mock, selectorOf(d));
  for (const d of appSide.ds)
    sighting(d).matched += countOf(app, selectorOf(d));
  console.log(
    coverageText(
      mock,
      "mock",
      new Map([
        ...sample.map((s): [string, string] => [s.mock, s.note]),
        ...mockSide.notes,
      ]),
      measureText(matched.mock.measure, matched.mock.tree, nodeText),
    ),
  );
  console.log(
    coverageText(
      app,
      "app",
      new Map([
        ...sample.flatMap((s): [string, string][] =>
          s.app === undefined ? [] : [[s.app, s.note]],
        ),
        ...appSide.notes,
      ]),
      measureText(matched.app.measure, matched.app.tree, nodeText),
    ),
  );
  const path = `${out}-coverage.json`;
  writeFileSync(
    path,
    JSON.stringify(
      { proto: name, picks, scene: st.scene?.name ?? null, mock, app },
      null,
      2,
    ) + "\n",
  );
  console.log(`wrote ${path}`);
  const mockLeft = mock.total - mock.mapped - mock.reported;
  const appLeft = app.total - app.mapped - app.reported;
  if (mapping) {
    undecided.mockParts += mockLeft;
    undecided.appParts += appLeft;
  }
  const entry = accountEntry(st.name);
  entry.parts = mock.unmappedParts;
  entry.open = mockSide.ds
    .filter((d) => d.kind === "open")
    .map((d) => ({
      selector: selectorOf(d),
      at: d.at,
      reason: d.reason,
      count: countOf(mock, selectorOf(d)),
    }));
  /** The areas left thin, then the parts by size. */
  const left = (c: Coverage, side: "mock" | "app"): string => {
    const areas = unmeasuredAreas(
      matched[side].measure,
      matched[side].tree,
      nodeText,
    );
    return `${areas === "" ? "" : `by area — ${areas}; `}largest part(s): ${largest(c)}`;
  };
  const largest = (c: Coverage): string =>
    c.unmappedParts
      .filter((p) => !p.container)
      .slice(0, 4)
      .map(
        (p) =>
          `${p.display}${p.count > 1 ? ` ×${p.count}` : ""} (${shareText(p.share)})`,
      )
      .join("; ");
  if (!mapping) {
    r.note(
      `${tag(st, "")}no --metrics mapping: the pairs are judged (${mock.mapped} of ${mock.total} mock element kinds compared), but no difference can be decided and the run gates none`,
    );
  } else if (failOnMetrics) {
    r.ok(
      tag(st, "every visible mock element kind is measured"),
      mockLeft === 0,
      `${mockLeft} of ${mock.total} compared with nothing — ${left(mock, "mock")}. Pair each (a "match" pin), or decide it (a decision on: mock); every one is under "coverage" above`,
    );
    r.ok(
      tag(st, "every visible app element kind is measured"),
      appLeft === 0,
      `${appLeft} of ${app.total} drawn by the app and compared with nothing — ${left(app, "app")}. Pair each (a "match" pin), or decide it (a decision on: app); listed above`,
    );
    const decidedHere = [...mock.sideOnly, ...app.sideOnly].filter(
      (x) => x.count > 0,
    ).length;
    if (decidedHere > 0) {
      r.note(
        `${tag(st, "")}${decidedHere} decided difference(s) one side draws alone — listed under "decisions" at the end`,
      );
    }
  } else if (mockLeft > 0 || appLeft > 0) {
    r.note(
      `${tag(st, "")}not measured: ${mockLeft} of ${mock.total} mock element kinds (${left(mock, "mock")}), ${appLeft} of ${app.total} app element kinds (${left(app, "app")})`,
    );
  }
}

/** Pairs a decision's own element may have: by these, the other side draws it (a pin, its words, its name). */
const STRONG: ReadonlySet<How> = new Set<How>(["pin", "text", "name"]);

/**
 * The matcher (./matcher.ts): both sides' element trees read, paired —
 * mapping entries and `match` corrections as pins, then regions, words and
 * names, repeated groups, order inside a pair, containers by their contents —
 * and every area left printed as missing (the mock draws it, the app not) or
 * extra, per layout area. Under --fail-on-metrics a leftover no decision
 * covers fails the run. Returns what the pairs compared of each side, for the
 * coverage pass. Writes `<out>-match.json` (both trees and every pair)
 * and `<out>-match.txt` (every pair, by area).
 */
async function runMatch(
  page: Page,
  r: ReturnType<typeof report>,
  st: RunState,
): Promise<SidesMatched> {
  const mapping = st.mapping;
  const mockFrame = await iframeIn(screen(page, "A"));
  if (!mockFrame) throw new Error("frame A (the mock) has no live iframe");
  const pinsM: PinSelector[] = [];
  const pinsA: PinSelector[] = [];
  /** Each correction by pin index on each side (a split's app side may be absent). */
  const wanted: {
    m: number;
    a: number | null;
    split: boolean;
    what: string;
    /** A `match` correction: nothing else checks that its selectors find an element drawn here. */
    correction: boolean;
    /** A mapping entry: the properties its values measure. */
    props: readonly string[];
  }[] = [];
  for (const t of mapping?.targets ?? []) {
    if (t.hover) continue;
    wanted.push({
      m: pinsM.length,
      a: pinsA.length,
      split: false,
      what: `entry ${t.key}`,
      correction: false,
      props: t.props,
    });
    pinsM.push({ selector: t.mock.selector, nth: t.mock.nth });
    pinsA.push({ selector: t.app.selector, nth: t.app.nth });
  }
  for (const c of mapping?.match ?? []) {
    const a = c.app === null ? null : pinsA.length;
    wanted.push({
      m: pinsM.length,
      a,
      split: c.split,
      what: `match ${c.mock.selector}${c.app ? ` ↔ ${c.app.selector}` : ""}`,
      correction: true,
      props: [],
    });
    pinsM.push(c.mock);
    if (c.app !== null) pinsA.push(c.app);
  }
  const sideDecisions = (side: "mock" | "app"): Decision[] =>
    (mapping?.decisions ?? []).filter((d) => d.target.on === side && covers(d));
  const selectorOf = (d: Decision): string =>
    d.target.on === "mock" || d.target.on === "app" ? d.target.selector : "";
  const sample = mapping?.sampleContent ?? [];
  const mock = await readTree(
    { frame: mockFrame, root: null },
    {
      pins: pinsM,
      sampleContent: sample.map((c) => c.mock),
      decided: sideDecisions("mock").map(selectorOf),
    },
  );
  const app = await readTree(await appMetricsScope(page), {
    pins: pinsA,
    sampleContent: sample.flatMap((c) => (c.app === undefined ? [] : [c.app])),
    decided: sideDecisions("app").map(selectorOf),
  });
  const nodeOfPin = (nodes: typeof mock.tree.nodes): Map<number, number> => {
    const out = new Map<number, number>();
    for (const n of nodes) for (const p of n.pins ?? []) out.set(p, n.id);
    return out;
  };
  const pm = nodeOfPin(mock.tree.nodes);
  const pa = nodeOfPin(app.tree.nodes);
  const corrections: Correction[] = [];
  const unresolved: string[] = [];
  /** By `"<mock>:<app>"`: the aspects a mapping entry pinning that pair measures by its values. */
  const measuredAspects = new Map<string, Aspect[]>();
  for (const w of wanted) {
    const m = pm.get(w.m);
    const a = w.a === null ? null : pa.get(w.a);
    if (!w.correction && m !== undefined && a !== undefined && a !== null)
      measuredAspects.set(`${m}:${a}`, aspectsMeasured(w.props));
    if (m === undefined || a === undefined) {
      // A mapping entry matching nothing fails the metrics pass by its
      // selector; a `match` correction is checked nowhere else.
      if (w.correction)
        unresolved.push(
          `${w.what}: ${m === undefined ? "the mock side" : "the app side"} finds no visible element in this state`,
        );
      continue;
    }
    corrections.push({ mock: m, app: a, split: w.split });
  }
  const result = matchTrees({
    mock: mock.tree,
    app: app.tree,
    corrections,
  });
  if (wanted.some((w) => w.correction) || result.conflicts.length > 0)
    r.ok(
      tag(st, "every match correction finds its elements and holds"),
      unresolved.length === 0 && result.conflicts.length === 0,
      [...unresolved, ...result.conflicts].join("; "),
    );
  // A verdict per pair, its crops, and the area roll-up.
  const verdicts = judgePairs({
    result,
    mock: mock.tree,
    app: app.tree,
    tol: metricsTolerance,
  });
  const sides = { mock: mock.tree, app: app.tree };
  const measured = (side: "mock" | "app") => ({
    measure: measureCompared({ tree: sides[side], side, result, verdicts }),
    tree: sides[side],
  });
  const matched: SidesMatched = {
    mock: measured("mock"),
    app: measured("app"),
  };
  const areas = rollUp({ verdicts, result, mock: mock.tree, app: app.tree });
  const crops = await writeCropSheets(page, st, mock.tree, app.tree, verdicts);
  const jsonPath = `${st.out}-match.json`;
  const txtPath = `${st.out}-match.txt`;
  writeFileSync(
    jsonPath,
    JSON.stringify(
      {
        proto: name,
        picks,
        scene: st.scene?.name ?? null,
        mock: mock.tree,
        app: app.tree,
        result,
        verdicts: verdicts.map((v) => ({ ...v, crop: crops.get(v) })),
      },
      null,
      1,
    ) + "\n",
  );
  writeFileSync(
    txtPath,
    `${matchText({ result, mock: mock.tree, app: app.tree, full: true })}\n\n${verdictText(
      {
        areas,
        mock: mock.tree,
        app: app.tree,
        crops,
        same: verdicts,
        full: true,
      },
    )}\n`,
  );
  console.log(
    matchText({
      result,
      mock: mock.tree,
      app: app.tree,
      shown: 8,
      files: `every pair in ${txtPath}, both trees in ${jsonPath}`,
    }),
  );
  console.log(
    verdictText({
      areas,
      mock: mock.tree,
      app: app.tree,
      crops,
      shown: 10,
      files: `every pair's verdict in ${txtPath}, one picture sheet per area: ${st.out}-pairs-<area>.png`,
    }),
  );
  areaVerdicts.push({ state: st.name, lines: rollUpLines(areas) });
  if (mapping) {
    const open = judgePairDifferences(
      r,
      st,
      verdicts,
      mock.tree,
      app.tree,
      measuredAspects,
    );
    // What sets each in the app, read now: the trees' elements are still
    // the page's (./open-items.ts).
    const traced = await readTraces(
      page,
      await appMetricsScope(page),
      traceRequests(open.map((o) => o.diff)),
    );
    attachReads({ diffs: open.map((o) => o.diff), ...traced }).forEach(
      (d, i) => {
        const pair = open[i]!;
        if (pair.holders[0]?.kind === "primitive-gap")
          gapPairs.push({ ...pair, open: d });
        else leaveOpen(d, pair.holders);
      },
    );
  }
  // What each decision on one side met: its own elements, paired or not.
  for (const [side, tree, partnerOf] of [
    ["mock", mock.tree, new Map(result.pairs.map((p) => [p.mock, p]))],
    ["app", app.tree, new Map(result.pairs.map((p) => [p.app, p]))],
  ] as const) {
    for (const d of sideDecisions(side)) {
      const roots = tree.nodes.filter(
        (n) => n.decided?.root === true && n.decided.selector === selectorOf(d),
      );
      for (const n of roots) {
        const p = partnerOf.get(n.id);
        const other =
          p === undefined
            ? undefined
            : side === "mock"
              ? app.tree.nodes[p.app]!
              : mock.tree.nodes[p.mock]!;
        // The other side draws it: a pin, or the same words or name on an
        // element of the same role (a decided button "Lyrics" is not drawn
        // by an app heading "Lyrics").
        if (
          p !== undefined &&
          other !== undefined &&
          (p.how === "pin" || (STRONG.has(p.how) && other.role === n.role))
        )
          sighting(d).paired.push({
            state: st.name,
            how: p.how,
            other: nodeText(other),
          });
        else sighting(d).unpaired++;
      }
    }
  }
  const open = [...result.missing, ...result.extra].filter(
    (l) => l.decided === undefined,
  );
  if (!mapping) return matched;
  undecided.unpaired += open.length;
  const say = (l: (typeof open)[number], tree: typeof mock.tree): string =>
    `${l.area}: ${nodeText(tree.nodes[l.id]!)}${l.ids.length > 1 ? ` ×${l.ids.length}` : ""}`;
  const unpaired = {
    missing: result.missing
      .filter((l) => l.decided === undefined)
      .map((l) => say(l, mock.tree)),
    extra: result.extra
      .filter((l) => l.decided === undefined)
      .map((l) => say(l, app.tree)),
  };
  accountEntry(st.name).unpaired = unpaired;
  if (failOnMetrics) {
    r.ok(
      tag(st, "every visible area is paired, or decided"),
      open.length === 0,
      `${result.missing.filter((l) => l.decided === undefined).length} missing and ${result.extra.filter((l) => l.decided === undefined).length} extra area(s), not decided — listed under "matched areas" above: make the app draw it (or stop drawing it), correct a wrong pair (the mapping's "match"), or decide it (a decision on: mock / app)`,
    );
  } else if (open.length > 0) {
    r.note(
      `${tag(st, "")}${open.length} area(s) missing or extra, not decided — pass --fail-on-metrics to make it a verdict`,
    );
  }
  return matched;
}

/** A difference to trace: undecided, held by an `open` entry, or claimed a primitive gap. */
interface TracedPair {
  diff: PairDifference;
  /** Every backed decision holding it: the first one covers it. */
  holders: Decision[];
}

/** An undecided difference (or one an `open` entry holds): an open item. */
function leaveOpen(d: OpenDiff, holders: readonly Decision[]): void {
  openPairs.push(d);
  decisionsHolding.set(
    d,
    holders.map((h) => h.at),
  );
}

/**
 * Every aspect a paired element differs in, against the mapping's decisions
 * on pairs: each is covered (decided, or open), or left undecided — failing
 * the run under --fail-on-metrics, and collected for the open entries the
 * close prints. An aspect a pinning entry measures by its values is the
 * value gate's, not asked twice.
 */
function judgePairDifferences(
  r: ReturnType<typeof report>,
  st: RunState,
  verdicts: readonly PairVerdict[],
  mock: ElementTree,
  app: ElementTree,
  measured: ReadonlyMap<string, readonly Aspect[]>,
): TracedPair[] {
  const diffs = pairDifferences({
    state: st.name,
    verdicts,
    mock,
    app,
    skip: measured,
  });
  const here = (st.mapping?.decisions ?? []).filter(
    (d) => d.target.on === "pair",
  );
  const usable = here.filter(covers);
  const scopes = verdicts.map((v) => ({
    area: v.area,
    part: partName(mock.nodes[v.mock]!, app.nodes[v.app]!),
    el: mock.nodes[v.mock]!.el,
  }));
  for (const d of here) {
    const t = d.target;
    if (t.on !== "pair") continue;
    const seen = sighting(d);
    seen.states.push(st.name);
    seen.pairsInScope += scopes.filter((x) => pairInScope(t, x)).length;
  }
  const left: PairDifference[] = [];
  const open: TracedPair[] = [];
  let decided = 0;
  for (const diff of diffs) {
    const by = coveringPairDecision(diff, usable);
    if (by === null) left.push(diff);
    else decided++;
    if (by === null || by.kind === "open" || by.kind === "primitive-gap")
      open.push({
        diff,
        holders: usable.filter((d) => coveringPairDecision(diff, [d]) !== null),
      });
    for (const d of here)
      if (d.target.on === "pair" && isAboutPair(d.target, diff))
        sighting(d).pairDiffs.push({
          diff,
          covered: by === d,
          decided: by !== null,
        });
  }
  undecided.pairAspects += left.length;
  const claimed = open.filter(
    (o) => o.holders[0]?.kind === "primitive-gap",
  ).length;
  const skipped = verdicts.reduce(
    (n, v) =>
      n +
      v.differences.filter((x) =>
        (measured.get(`${v.mock}:${v.app}`) ?? []).includes(x.aspect),
      ).length,
    0,
  );
  console.log(
    `pair differences: ${diffs.length} differing aspect(s) to decide — ${decided} covered by a decision${claimed > 0 ? ` (${claimed} claimed a primitive gap: judged when the run closes)` : ""}, ${left.length} not${skipped > 0 ? `; ${skipped} more measured by a mapping entry's values (the value gate's)` : ""}`,
  );
  for (const x of left.slice(0, 12))
    console.log(
      `    UNDECIDED ${x.area} · ${x.part} [${x.how}] ${x.aspect}: ${x.what}`,
    );
  if (left.length > 12)
    console.log(
      `    … +${left.length - 12} more — the open entries to paste are printed at the end`,
    );
  if (failOnMetrics)
    r.ok(
      tag(st, "every differing aspect of a paired element is decided"),
      left.length === 0,
      `${left.length} differing aspect(s) no decision covers — make the app match, correct a wrong pair (the mapping's "match": pin or split), or decide each (a decision on: pair; the open items, each with its fix, are printed at the end)`,
    );
  return open;
}

/** Rows per picture sheet: a canvas stays under the browser's size limit. */
const SHEET_ROWS = 120;

/**
 * Each area's pairs as a picture sheet (./crops.ts): the mock's element beside
 * the app's, captioned with its number, how it was paired and its verdict.
 * Each side is captured once (its frame's iframe, or the inline counterpart's
 * box), so the crops are of the state the trees were read in. Returns where
 * each pair is drawn (`<sheet> #<row>`).
 */
async function writeCropSheets(
  page: Page,
  st: RunState,
  mock: ElementTree,
  app: ElementTree,
  verdicts: readonly PairVerdict[],
): Promise<Map<PairVerdict, string>> {
  const out = new Map<PairVerdict, string>();
  const mockShot = await screen(page, "A")
    .locator("iframe:not([aria-hidden])")
    .screenshot({ timeout: 15_000 });
  const appHost = page.locator(appSelector("found"));
  const appIframe = appHost.locator("iframe:not([aria-hidden])");
  const appShot = await (
    (await appIframe.count()) > 0 ? appIframe : appHost
  ).screenshot({ timeout: 15_000 });
  const areas = [...new Set(verdicts.map((v) => v.area))];
  const slugs = new Map<string, string>();
  for (const area of areas) {
    const here = verdicts.filter((v) => v.area === area);
    const slug = area.replace(/[^a-z0-9]+/gi, "-").toLowerCase();
    const taken = slugs.get(slug);
    if (taken !== undefined)
      throw new Error(
        `crop sheets: the areas "${taken}" and "${area}" would write one file (${slug})`,
      );
    slugs.set(slug, area);
    for (let part = 0; part * SHEET_ROWS < here.length; part++) {
      const chunk = here.slice(part * SHEET_ROWS, (part + 1) * SHEET_ROWS);
      const file = `${st.out}-pairs-${slug}${part > 0 ? `-${part + 1}` : ""}.png`;
      const rows: CropRow[] = chunk.map((v, i) => {
        const n = part * SHEET_ROWS + i + 1;
        const aspects = [...new Set(v.differences.map((d) => d.aspect))];
        return {
          caption: `#${n} [${v.how}] ${partName(mock.nodes[v.mock]!, app.nodes[v.app]!)} — ${aspects.length === 0 ? "same" : `different: ${aspects.join(", ")}`}`,
          mock: mock.nodes[v.mock]!.box,
          app: app.nodes[v.app]!.box,
          different: aspects.length > 0,
        };
      });
      const png = await cropSheet(
        page,
        { png: mockShot, view: mock.view },
        { png: appShot, view: app.view },
        rows,
        `${st.name} · ${area}${part > 0 ? ` (${part + 1})` : ""}`,
      );
      writeFileSync(file, png);
      chunk.forEach((v, i) =>
        out.set(v, `${file} #${part * SHEET_ROWS + i + 1}`),
      );
    }
  }
  return out;
}

/**
 * The token groups this view reads in the app and whether its theme sets
 * them (./theme-groups.ts): a group read here and set by nothing paints its
 * schema defaults, and no failing value need point at it (a chart's colour
 * nobody mapped). Listed every run; under --fail-on-metrics each one no
 * decision covers (`on: "token-group"`) is a FAIL, and so is an app painting
 * no theme of its own.
 */
async function runThemeGroups(
  page: Page,
  r: ReturnType<typeof report>,
  st: RunState,
): Promise<void> {
  const owners = await tokenOwners();
  const groupDecisions = (st.mapping?.decisions ?? []).filter(
    (d) => d.target.on === "token-group",
  );
  const groupOf = (d: Decision): string =>
    d.target.on === "token-group" ? d.target.group : "";
  const declared = new Map(
    groupDecisions
      .filter(covers)
      .map((d) => [
        groupOf(d),
        `${d.at}, ${DECISION_KINDS[d.kind].label}: ${d.reason}`,
      ]),
  );
  const known = new Set([...owners.values()].map((o) => o.group));
  const unknown = groupDecisions.map(groupOf).filter((g) => !known.has(g));
  if (unknown.length > 0) {
    r.fail(
      tag(st, "every token-group decision names a declared token group"),
      `${unknown.join(", ")} — no defineTokenGroup declares it (groups: ${[...known].sort().join(", ")})`,
    );
  }
  const scope = await appMetricsScope(page);
  const groups = await readThemeGroups(scope.frame, scope.root, owners);
  console.log(themeGroupsText(groups, declared));
  if (groups.scope === null) {
    // Nothing to judge the theme by: said, never read as "all set".
    r.fail(
      tag(st, "the app's theme boundary is found"),
      'no visible [data-theme-scope^="app:"] element in the counterpart — the token groups its theme sets could not be read',
    );
    return;
  }
  const allAtDefaults = groupsAtDefaults(groups, new Set());
  for (const d of groupDecisions) sighting(d).states.push(st.name);
  for (const d of groupDecisions) {
    if (allAtDefaults.some((g) => g.group === groupOf(d)))
      sighting(d).atDefaults.push(st.name);
  }
  const atDefaults = groupsAtDefaults(groups, new Set(declared.keys()));
  if (st.mapping) undecided.tokenGroups += atDefaults.length;
  accountEntry(st.name).atDefaults = atDefaults;
  const why = `${atDefaults.length} token group(s) this view reads that the app's theme sets none of, so they paint their schema defaults: ${atDefaults
    .map((g) => `${g.group} (read by ${g.readBy})`)
    .join(
      ", ",
    )} — set each from the mock, or decide it (a decision on: token-group)`;
  const ownWhy = `the app paints the desktop's theme (${groups.themeId ?? "?"}), none of its own — a mock's look is the app's theme (prototypes/CLAUDE.md § Matching, step 2)`;
  if (failOnMetrics && st.mapping) {
    r.ok(
      tag(st, "every token group this view reads is set by the app's theme"),
      atDefaults.length === 0,
      why,
    );
    r.ok(
      tag(st, "the app paints a theme of its own"),
      !groups.desktopTheme,
      ownWhy,
    );
  } else {
    if (atDefaults.length > 0) r.note(`${tag(st, "")}${why}`);
    if (groups.desktopTheme) r.note(`${tag(st, "")}${ownWhy}`);
  }
}

async function capture(
  loc: Locator,
  prefix: string,
  suffix: string,
): Promise<Buffer> {
  const png = await loc.screenshot({ timeout: 15_000 });
  const path = `${prefix}-${suffix}.png`;
  writeFileSync(path, png);
  console.log(`wrote ${path}`);
  return png;
}

type Harness = Parameters<Parameters<typeof withBrowser>[0]>[0];
type Report = ReturnType<typeof report>;

/**
 * One declared state, compared: the canvas opened on it in a fresh session
 * (the canvas remembers its frames per tab session, so a second state never
 * inherits the first one's), the app moved by the mapping's setup for it,
 * measured, coverage read, and — unless --metrics-only — photographed and
 * diffed. Returns the mock's document URL (the content host, with the picks),
 * for the views exploration.
 */
/** What a state's run hands the views exploration: the mock's document and the size it was compared at. */
interface MockDoc {
  url: string;
  size: { w: number; h: number };
}

/**
 * How one state's run ended: measured, or not — a check the state could not
 * pass before measuring (the mock not on its scene, a setup click matching
 * nothing, …), already failed on the report under the state's name. The run
 * goes on to the next state; the failure keeps its verdict red.
 */
type StateOutcome = { kind: "measured"; doc: MockDoc } | { kind: "unmeasured" };

async function runState(
  h: Harness,
  r: Report,
  st: RunState,
): Promise<StateOutcome> {
  const scene = st.scene;
  const out = st.out;
  if (states.length > 1) {
    console.log(
      `\n=== state ${st.name}${scene ? ` (${scene.fragment})` : " (no scene)"} ===`,
    );
  }
  if ((await runSeeds(r, st)) === "failed") return { kind: "unmeasured" };
  const initial = viewportRenderSize(meta.viewport);
  const { page, captured, context } = await h.session({
    viewport: {
      width: 2 * (width ?? initial.w) + CHROME.width,
      height: initial.h + CHROME.height,
    },
    colorScheme,
    appColorScheme: forcedScheme,
  });

  /** The state ends unmeasured: its failure is on the report; its page errors may say why. */
  const unmeasured = async (): Promise<StateOutcome> => {
    for (const err of captured.pageErrors)
      r.note(`${tag(st, "")}page error: ${err}`);
    await context.close();
    return { kind: "unmeasured" };
  };

  // A fresh session: the canvas opens as frame A alone, then gets the Real app.
  // Frame A holds the run's picks as its own (`;variant=`), never the
  // prototype's shared picks record: two runs on one mock at once (or a person
  // picking meanwhile) cannot show this run another variant.
  await openCanvas(page, name, {
    picks,
    ...(scene ? { scene: scene.name } : {}),
  });
  await addSource(page, REAL_APP_LABEL);
  // Adding a source swipes it over frame A — one box, A clipped over B, and
  // no options pill. Each screen is photographed on its own, side by side.
  await setLayout(page, "side");
  const mock = page.locator(mockSelector());
  const counterpart = page.locator(appSelector());

  // The Real app frame joins once compare's plugin has loaded, then resolves.
  await page
    .locator(`${appSelector("found")}, ${appSelector("unresolved")}`)
    .first()
    .waitFor({ state: "attached", timeout: 30_000 });
  if ((await page.locator(appSelector("found")).count()) === 0) {
    const why = (await counterpart.innerText()).replace(/\s+/g, " ").trim();
    r.fail(tag(st, "counterpart resolves on this deploy"), why);
    return unmeasured();
  }

  // One size for both frames, at 100%: the preset --width names, else the
  // size the prototype declares — a preset (This window reads as one), or Responsive with the window sized
  // so the frames come out at the size a responsive page renders at.
  const declared = meta.viewport;
  let preset: (typeof DEVICE_SIZES)[number] | undefined;
  // A width no preset has is Responsive, the window sized until the frames
  // come out that wide (at the declared size's height).
  let target = initial;
  if (width !== undefined) {
    preset = DEVICE_SIZES.find((p) => p.w === width);
    if (!preset) target = { w: width, h: initial.h };
  } else if (declared.kind === "preset") {
    preset = DEVICE_SIZES.find((p) => p.name === declared.preset);
  } else if (declared.kind === "window") {
    // The viewer's own window has no meaning in a headless run: take the
    // preset every headless render of `window` uses.
    preset = DEVICE_SIZES.find((p) => p.name === HEADLESS_PRESET);
  }
  if (preset) {
    await pickSizeAtActual(page, preset.name);
    await page.setViewportSize({
      width: 2 * preset.w + CHROME.width,
      height: preset.h + CHROME.height,
    });
  } else {
    await pickSizeAtActual(page, "Responsive");
    await sizeWindowTo(page, target);
  }

  await page.locator(mockSelector("found")).waitFor({ timeout: 20_000 });
  await page.mouse.move(0, 0);
  await settle(page);

  // The size the canvas actually settled on, read off frame A's document.
  const size = await mockSize(page);
  console.log(`size:         ${size.w}×${size.h}`);

  // The mock must show the variant asked for — checked on the document
  // itself, since a capture of the default would diff just as happily.
  // Unpicked options too, colors included: the header names their defaults.
  const shown = await shownPicks(page);
  const off = shown.filter((p) => !p.matches);
  if (off.length > 0) {
    r.fail(
      tag(st, "the mock shows the picked options (or the defaults)"),
      off
        .map(
          (p) =>
            `${p.name}=${String(p.shown)}, wanted ${p.wanted}${
              p.name in picks ? "" : " (its default)"
            }`,
        )
        .join("; "),
    );
    return unmeasured();
  }
  if (shown.length > 0) {
    console.log(
      `options shown: ${shown.map((p) => `${p.name}=${p.shown ?? `${p.wanted} (default)`}`).join(", ")}`,
    );
  }

  // The mock must be on the scene asked for — its document's own fragment.
  if (scene) {
    const mockFrame = await iframeIn(screen(page, "A"));
    const hash = mockFrame
      ? await mockFrame.evaluate(() => location.hash)
      : null;
    if (hash !== scene.fragment) {
      r.fail(
        tag(st, `the mock is on scene ${scene.name}`),
        `its location.hash is ${String(hash)}, wanted ${scene.fragment}`,
      );
      return unmeasured();
    }
  }

  if (width !== undefined && size.w !== width) {
    r.fail(
      tag(st, `the frames are ${width}px wide`),
      `they settled at ${size.w}×${size.h} — the window could not be sized to it`,
    );
    return unmeasured();
  }

  // The URL the mock's document was SERVED at (its navigation entry), not its
  // location now, which the page or the session may have rewritten since
  // (`history.replaceState`): the views exploration opens it again.
  const mockDoc = await (
    await iframeIn(screen(page, "A"))
  )?.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0];
    if (!nav) throw new Error("the mock's document has no navigation entry");
    return nav.name;
  });
  if (mockDoc === undefined)
    throw new Error("frame A (the mock) has no live iframe");
  if (scene && !st.mapping?.appSetup.length) {
    r.note(
      `${tag(st, "")}the app was not moved for this scene (no appSetup step applies): it is compared in the state the app opens in`,
    );
  }
  if ((await runSetup(page, r, st)) === "failed") {
    return unmeasured();
  }
  const covered = await runMetrics(page, r, size, st);
  const matched = await runMatch(page, r, st);
  await runCoverage(page, r, st, covered, matched);
  await runThemeGroups(page, r, st);
  if (metricsOnly) {
    for (const err of captured.pageErrors)
      r.note(`${tag(st, "")}page error: ${err}`);
    await context.close();
    return { kind: "measured", doc: { url: mockDoc, size } };
  }

  const mockPng = await capture(mock, out, "mock");
  const appPng = await capture(counterpart, out, "app");

  const diff = await diffImages(page, mockPng, appPng, {
    threshold,
    labels: [`mock — ${meta.title}`, `app — ${counterpartName}`],
  });
  writeFileSync(`${out}-diff.png`, diff.diffPng);
  console.log(`wrote ${out}-diff.png`);
  writeFileSync(`${out}-side-by-side.png`, diff.sideBySidePng);
  console.log(`wrote ${out}-side-by-side.png`);

  const pct = (diff.ratio * 100).toFixed(2);
  console.log(
    `sizes:        mock ${diff.a.width}×${diff.a.height}, app ${diff.b.width}×${diff.b.height}`,
  );
  console.log(
    `mismatch:     ${pct}% of ${diff.total} pixels differ (threshold ${threshold})`,
  );
  console.log(`heatmap (% differing per cell, top-left → bottom-right):`);
  console.log(heatmapText(diff.grid));

  // The colour report: the pixel diff is salient by construction (a surface a
  // shade off passes it), so the palette, region means and tone profiles are
  // reported separately, with the colours named.
  const colors = await colorReport(page, mockPng, appPng, {
    deltaE,
    labels: ["mock", "app"],
  });
  writeFileSync(`${out}-colors.png`, colors.sheetPng);
  console.log(`wrote ${out}-colors.png`);
  console.log(
    `colour report (ΔE ${deltaE} = drifting; ~2 is just noticeable):`,
  );
  console.log(colorReportText(colors));

  r.ok(
    tag(st, "both frames captured at the canvas size"),
    diff.a.width === size.w && diff.b.width === size.w,
    `mock ${diff.a.width}px, app ${diff.b.width}px, canvas ${size.w}px — a narrower capture means the frame was clipped by the window`,
  );
  r.ok(
    tag(st, "both frames have the same size"),
    diff.sameSize,
    `mock ${diff.a.width}×${diff.a.height} vs app ${diff.b.width}×${diff.b.height}; compared the top-left ${diff.compared.width}×${diff.compared.height}`,
  );
  if (failAbove !== undefined) {
    r.ok(
      tag(st, `mismatch is at most ${failAbove}%`),
      diff.ratio * 100 <= failAbove,
      `${pct}% differs`,
    );
  }
  for (const err of captured.pageErrors) {
    r.note(`${tag(st, "")}page error: ${err}`);
  }
  await context.close();
  return { kind: "measured", doc: { url: mockDoc, size } };
}

/**
 * The views block: which declared states the run measured, which it did not,
 * and the states a click reaches in the mock that no declared state draws —
 * explored on the mock's own document, never assumed from what was run.
 */
async function runViews(
  h: Harness,
  r: Report,
  mockDoc: MockDoc,
): Promise<void> {
  for (const [scene, note] of skipped) {
    console.log(`  not opened here: ${scene} — ${note}`);
  }
  if (onlyScene) {
    console.log(
      `views:        this run measured ${onlyScene.name} only; not measured: ${
        notRun.map((s) => s.name).join(", ") || "(none)"
      } — run without --scene to measure every declared state and explore for undeclared ones`,
    );
    const why = `--scene measures one state: ${
      notRun.length > 0
        ? `${notRun.length} other declared state(s) not measured (${notRun.map((s) => s.name).join(", ")}) and `
        : ""
    }the mock not explored for states no scene declares — run without --scene for the verdict`;
    if (failOnMetrics) r.ok("every view of the mock is measured", false, why);
    else r.note(why);
    return;
  }
  const { context } = await h.session({ colorScheme });
  // One exclude list for every state explored: only the entries no `scene` scopes.
  const mapping0 = loadFor(null);
  const views = await exploreViews(
    context,
    mockDoc.size,
    mockDoc.url.replace(/#.*$/, ""),
    meta.scenes,
    {
      sampleContent: (mapping0?.sampleContent ?? []).map((c) => c.mock),
      // What the mock draws alone, decided or open: not a state of its own.
      mockOnly: (mapping0?.decisions ?? []).flatMap((d) =>
        d.target.on === "mock" && covers(d) ? [d.target.selector] : [],
      ),
    },
  );
  await context.close();
  console.log(viewsText(views));
  const path = `${out}-views.json`;
  writeFileSync(
    path,
    JSON.stringify({ proto: name, picks, ...views }, null, 2) + "\n",
  );
  console.log(`wrote ${path}`);
  const undeclared = views.undeclared.length;
  const why = `${undeclared} state(s) one click from the start draw what no declared state draws (${views.undeclared
    .map((u) => `"${u.via[0]?.label ?? ""}"`)
    .join(
      ", ",
    )}) — declare each as a scene in the mock; listed under "views" above`;
  const unreached = views.declared.filter((d) => d.sameAsStart);
  const unreachedWhy = `scene(s) drawing exactly the start's element kinds — the page does not seem to read their fragment at load, so the start was measured under their name: ${unreached
    .map((d) => `${d.name} (${d.fragment})`)
    .join(", ")}`;
  const blockedWhy = `${views.blocked.length} clickable(s) not clicked, another element drawn over them — the mock was explored in part: ${views.blocked.join("; ")}`;
  const budgetWhy = `${views.notClicked} clickable element(s) not clicked (the exploration's click budget ran out) — the mock was explored in part`;
  const docsWhy = `${views.otherDocs.length} click(s) open another document of the mock, which no scene of this one declares: ${views.otherDocs.join("; ")}`;
  if (failOnMetrics) {
    r.ok(
      "every state a click reaches in the mock is a declared scene",
      undeclared === 0,
      why,
    );
    r.ok(
      "every declared scene opens a state of its own",
      unreached.length === 0,
      unreachedWhy,
    );
    r.ok(
      "the exploration clicked every clickable it planned",
      views.notClicked === 0,
      budgetWhy,
    );
    r.ok(
      "every clickable the exploration planned is reachable by a pointer",
      views.blocked.length === 0,
      blockedWhy,
    );
    r.ok(
      "no click opens another document of the mock",
      views.otherDocs.length === 0,
      docsWhy,
    );
  } else {
    if (undeclared > 0) r.note(why);
    if (unreached.length > 0) r.note(unreachedWhy);
    if (views.notClicked > 0) r.note(budgetWhy);
    if (views.blocked.length > 0) r.note(blockedWhy);
    if (views.otherDocs.length > 0) r.note(docsWhy);
  }
}

/**
 * Each `primitive-gap` decision against what the run knows of the differences
 * it covers (./gap-claims.ts). One that does not stand is not backed, as if it
 * had not been from the start: what it covered goes to the next decision
 * holding it, else is undecided again, an open item with its change.
 */
async function judgeGapClaims(): Promise<void> {
  const claims = allDecisions.filter(
    (d) => d.kind === "primitive-gap" && !backing.has(d.at),
  );
  if (claims.length === 0) return;
  const root = await appSourceRoot();
  const facts: GapFacts = {
    parts: await readPartCatalog(root ?? REPO_ROOT),
    tokens: await tokenOwners(),
    callsOf: (at) => (root === null ? [] : readCallSites(root, at)),
  };
  // A setting closes a difference only when every one reading it, claimed
  // or open, asks the same of it.
  const changes = changesOf(
    [...openPairs, ...gapPairs.map((g) => g.open)],
    metricsTolerance,
  );
  // By `at`: each state holds its own copies of the decisions.
  const holderOf = (g: TracedPair): Decision | undefined =>
    g.holders.find((h) => !backing.has(h.at));
  // A refusal hands differences to a later claim, which is then judged on them too.
  for (let refused = true; refused;) {
    refused = false;
    for (const d of claims) {
      if (backing.has(d.at)) continue;
      const rows = sighting(d)
        .rows.map((x) => x.row)
        .filter((row) => coveringDecision(row, [d]) !== null);
      const why =
        unknownTried(d, facts) ??
        gapRefusal({
          decision: d,
          diffs: gapPairs
            .filter((g) => holderOf(g)?.at === d.at)
            .map((g) => ({ diff: g.open, change: changes.get(g.open)! })),
          rows,
          facts,
          tol: metricsTolerance,
        });
      if (why === null) continue;
      backing.set(d.at, why);
      refused = true;
      const left = rows.filter(
        (row) =>
          !allDecisions.some(
            (h) =>
              !backing.has(h.at) &&
              sighting(h).rows.some((x) => x.row === row) &&
              coveringDecision(row, [h]) !== null,
          ),
      );
      undecided.values += left.length;
      undecided.differences += new Set(
        left.map((r) => `${r.prop}\u0000${r.mock}\u0000${r.app}`),
      ).size;
    }
  }
  for (const g of gapPairs) {
    const by = holderOf(g);
    for (const d of allDecisions)
      for (const x of sighting(d).pairDiffs)
        if (x.diff === g.diff) {
          x.covered = by?.at === d.at;
          x.decided = by !== undefined;
        }
    if (by === undefined) undecided.pairAspects++;
    if (by === undefined || by.kind === "open")
      leaveOpen(
        g.open,
        g.holders.filter((h) => !backing.has(h.at)),
      );
  }
}

/** The checkout the app under test was built from (an owner stamp's line is a line of its source); null: not on this machine. */
async function appSourceRoot(): Promise<AppPath | null> {
  // A composition's deploy is named `<composition>.<checkout>`.
  const checkout = String(targetNamespace()).split(".").at(-1)!;
  if (checkout === String(MAIN_WORKTREE_NAME)) return servedMainRoot();
  const dir = joinAppPath(
    await getMainRepoRoot(REPO_ROOT),
    ".claude/worktrees",
    checkout,
  );
  return existsSync(dir) ? dir : null;
}

/**
 * The closing decisions block and the gate: every decision judged from its
 * backing and what the states saw (./decisions.ts), the decided differences
 * listed by kind with their reasons, the open items, the stale ones, and one
 * line — pass, clean / pass, with N decided differences / not a pass.
 */
async function closeDecisions(
  r: Report,
  unmeasured: readonly string[],
): Promise<void> {
  await judgeGapClaims();
  undecided.views = [
    ...(onlyScene ? notRun.map((s) => s.name) : []),
    ...unmeasured,
  ];
  // A view decision is judged only where it applied: under this run's picks
  // (its `when`), on a run opening every view.
  const viewsDecidedHere = new Set(
    (mapping0All?.decisions ?? []).map((d) => d.at),
  );
  /** The run measured every view it opens: a pair decision's verdicts seen nowhere are gone. */
  const everyView = onlyScene === null && unmeasured.length === 0;
  const standings = allDecisions.map((d) => ({
    d,
    s: judge(
      d,
      sighting(d),
      backing.get(d.at) ?? null,
      d.target.on === "pair"
        ? everyView
        : onlyScene === null && viewsDecidedHere.has(d.at),
    ),
  }));
  if (metricsPath === undefined) return;
  // Every check failed so far: the decision checks below are not made yet.
  const otherFailures = r.failures.length + elsewhereProblems.length;
  console.log(
    decisionsText({
      mapping: metricsPath,
      standings,
      facts: refFacts,
      left: undecided,
      otherFailures,
    }),
  );
  if (elsewhereProblems.length > 0) {
    r.fail(
      "every view handed to another mapping is measured there",
      elsewhereProblems.join("; "),
    );
  }
  const stale = standings.filter(
    (x) => x.s.kind === "stale" || x.s.kind === "invalid",
  );
  const open = standings.filter((x) => x.s.kind === "open");
  const staleWhy = `${stale.length} decision(s) stale or not backed: ${stale
    .map(
      (x) =>
        `${x.d.at} (${x.s.kind === "stale" || x.s.kind === "invalid" ? x.s.why : ""})`,
    )
    .join("; ")}`;
  const openWhy = `${open.length} open item(s), not decided: ${open
    .map((x) => x.d.at)
    .join(", ")} — fix each, or decide it`;
  const gate = gateVerdict(standings, undecided, otherFailures);
  if (failOnMetrics) {
    r.ok(
      "every decision holds (backed, not stale)",
      stale.length === 0,
      staleWhy,
    );
    r.ok("no open item is left", open.length === 0, openWhy);
  } else {
    if (stale.length > 0) r.note(staleWhy);
    if (open.length > 0) r.note(openWhy);
  }
  r.note(`decisions gate: ${gate.line}`);
  closeOpenPairs(r, everyView);
}

/** Open items printed with the differences each closes; the rest are a line each. */
const OPEN_ITEMS_FULL = 10;

/**
 * The open items (./open-items.ts): every differing aspect nobody decided,
 * grouped by the change that closes it and ranked by how much it shows —
 * printed, written to `<out>-open-items.json` with their entries in
 * `<out>-open-decisions.json`, and, under --add-open-decisions on a run
 * measuring every view, written to the mapping's `decisions` in place of
 * the entries an earlier run wrote under the same picks — open items, never
 * an invented decision. An `open` entry written by hand stays, and what it
 * holds is written in no other.
 */
function closeOpenPairs(r: Report, everyView: boolean): void {
  if (metricsPath === undefined || openPairs.length === 0) return;
  // Made under the run's own picks: an entry applies to that variant only
  // (another variant's verdicts would read it resolved).
  const when = Object.keys(picks).length > 0 ? { when: { ...picks } } : {};
  const items = openItems(openPairs, metricsTolerance);
  const raw = JSON.parse(readFileSync(metricsPath, "utf8")) as {
    decisions?: unknown[];
  };
  const had = raw.decisions ?? [];
  const kept = had.filter((d) => !isReplaced(d, picks));
  const replaced = had.length - kept.length;
  const keptAt = new Set(
    had.flatMap((d, i) => (kept.includes(d) ? [`decisions.${i}`] : [])),
  );
  const entries = openEntries(items, (d) =>
    decisionsHolding.get(d)!.some((at) => keptAt.has(at)),
  ).map((e) => ({ ...e, ...when }));
  const file = `${out}-open-decisions.json`;
  const itemsFile = `${out}-open-items.json`;
  writeFileSync(file, JSON.stringify(entries, null, 2) + "\n");
  // Each difference without its scope's token values: thousands, the same
  // for every element of a theme.
  const bare = ({ values: _values, ...d }: OpenDiff) => d;
  writeFileSync(
    itemsFile,
    JSON.stringify(
      items.map((it) => ({ ...it, diffs: it.diffs.map(bare) })),
      null,
      1,
    ) + "\n",
  );
  writeFileSync(
    `${out}-pair-differences.json`,
    JSON.stringify(openPairs.map(bare), null, 1) + "\n",
  );
  console.log(
    openItemsText({
      items,
      full: OPEN_ITEMS_FULL,
      file: itemsFile,
      tol: metricsTolerance,
    }),
  );
  console.log(
    `  as open entries for the mapping's decisions: ${file} (${entries.length})${addOpenDecisions ? "" : `; --add-open-decisions writes them${replaced > 0 ? `, in place of the ${replaced} an earlier run wrote under these picks` : ""}`}`,
  );
  if (!addOpenDecisions) return;
  if (!everyView) {
    r.fail(
      "--add-open-decisions appends to the mapping",
      onlyScene !== null
        ? "a --scene run sees one view: run it on every view, so an entry is not written for one view and missed for the others"
        : "a view was not measured (its FAIL is above): fix it and run again, so no view's differences are missed",
    );
    return;
  }
  raw.decisions = [...kept, ...entries];
  writeFileSync(metricsPath, JSON.stringify(raw, null, 2) + "\n");
  r.note(
    `wrote ${entries.length} open item(s) on pairs to ${metricsPath}${replaced > 0 ? ` in place of the ${replaced} an earlier run wrote under the same picks` : ""}: fix what each names, or decide it (a kind, its backing and a reason)`,
  );
}

await withBrowser(async (h) => {
  const r = report(`compare-diff — ${meta.title}`);
  if (states.length === 0) throw new Error("no state to run");
  let mockDoc: MockDoc | undefined;
  /** States the run opened and could not measure: their failures are above. */
  const unmeasured: string[] = [];
  // Each state starts from the same data: what one state's setup saved (a
  // DataView's fields, its layout) is put back before the next one opens.
  const outcomes = await runEachFromBaseline(states, h.restoreWrites, (st) =>
    runState(h, r, st),
  );
  for (const [i, outcome] of outcomes.entries()) {
    if (outcome.kind === "measured") mockDoc = outcome.doc;
    else unmeasured.push(states[i]!.name);
  }
  if (mockDoc === undefined) {
    r.note(
      "views: not explored — no state was measured (each one's failure is above)",
    );
  } else {
    await runViews(h, r, mockDoc);
  }
  if (areaVerdicts.length > 0) {
    console.log(
      [
        "areas (mock → app; per pair in each state's <out>-match.txt, pictures in <out>-pairs-<area>.png):",
        ...areaVerdicts.flatMap((a) => [
          `  [${a.state}]`,
          ...a.lines.map((l) => `    ${l}`),
        ]),
      ].join("\n"),
    );
  }
  const left = accountForText();
  if (left !== null) console.log(left);
  if (metricsPath !== undefined) await closeDecisions(r, unmeasured);
  // The raw count, always: collapsed causes can read short while many
  // values are still off.
  if (rawCounts.length > 0) {
    const off = rawCounts.reduce((n, c) => n + c.off, 0);
    const total = rawCounts.reduce((n, c) => n + c.total, 0);
    const per = rawCounts
      .map((c) => `${c.state} ${c.off} of ${c.total}`)
      .join(", ");
    console.log(
      `values off (raw): ${off} of ${total}${rawCounts.length > 1 ? ` — ${per}` : ""}`,
    );
    r.note(
      `values off (raw): ${off} of ${total}${rawCounts.length > 1 ? ` (${per})` : ""}`,
    );
  }
  // A variant nobody picked was photographed at its default — say so beside
  // the verdict, where a reader of the number will see it.
  const unpicked = meta.options.filter((o) => !(o.name in picks));
  if (unpicked.length > 0) {
    r.note(
      `mock captured at its default ${unpicked
        .map((o) => `${o.name}=${o.default}`)
        .join(", ")} — pass --options to compare another variant (${unpicked
        .map((o) => `${o.name}: ${describeOptionValues(o)}`)
        .join("; ")})`,
    );
  }
  await r.finish();
});
