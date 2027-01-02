import { join } from "node:path";
import { readFileSync } from "@plugins/packages/plugins/timed-fs/core";
import { getWorktreeRoot } from "@plugins/infra/plugins/spawn/core";
import { APP_STYLESHEET_PATH } from "@plugins/primitives/plugins/css/plugins/ui-kit/core";
import type {
  Check,
  CheckResult,
} from "@plugins/framework/plugins/tooling/core";
import { spacingDeclarations } from "./css-spacing";
import { debtOnlyShrinks } from "./debt-only-shrinks";
import {
  owedReadsWithoutFloor,
  padderCount,
  paddersWithoutOwed,
  paddersWithoutReset,
} from "./padders";
import { CSS_RULE } from "./rules";

const PARTS_STYLESHEET_PATH =
  "plugins/primitives/plugins/css/plugins/surface-parts/web/internal/parts.css";

/**
 * `surface-parts:padders-reset` — every `@utility` of the app stylesheet that
 * pads on the inline axis also resets the surface parts' step-out distances on
 * each side it pads, or, when it is a region, says the padding it applies.
 *
 * A part on `fill` or `edge` steps out of its region by the distance the
 * region declared. A box that pads without being a region must zero that
 * distance for what is inside it, or a part below it overhangs the box. The
 * padding utilities carry the reset themselves, so a padder that forgets has
 * no spelling among them — as long as a utility added later carries it too,
 * which is what this check holds. A region written as a utility (`part-menu`,
 * `cp-panel`) says, to the letter, the padding it applies as the distance.
 *
 * The same holds for what is OWED (`--part-owed-<side>`, the inset nobody
 * applied yet): a padder moved its content in, so it says nothing is owed
 * inside it, or a follower there pays the surface's inset on top of the
 * box's padding (the plan's trap 1b, decision 3 of
 * research/2026-12-07-global-one-spacing-system-rail-deletion.md).
 * `inherit` is accepted from any padder: the check cannot tell room beside
 * the content from the inset (both are padding), so a padder that says
 * `inherit` is a statement read by a reviewer, not a proof.
 *
 * And a stylesheet reads what is owed with its floor: nothing says it outside
 * every surface, so a read without the chrome-pad fallback pays nothing there
 * (script reads it through `PART_OWED_START` / `_END`).
 *
 * No flaw: CSS has no way to make one `@utility` include another's
 * declarations by construction, so the invariant spans declarations and is
 * checked rather than designed away.
 */
const paddersReset: Check = {
  id: "surface-parts:padders-reset",
  description:
    "every inline-padding @utility in app.css resets (or, a region, says its own padding as) the surface parts' step-out distances on each side it pads (--part-out-fill-start/-end, --part-out-edge-start/-end), and says what is still owed inside it (--part-owed-start/-end); every read of what is owed falls back to the chrome pad",
  async run(): Promise<CheckResult> {
    const root = await getWorktreeRoot();
    const css = readFileSync(join(root, APP_STYLESHEET_PATH), "utf8");
    if (padderCount(css) === 0) {
      return {
        ok: false,
        message: `${APP_STYLESHEET_PATH}: found no @utility that pads on the inline axis — the scan no longer matches the stylesheet.`,
        hint: "Update padders.ts in this check to the stylesheet's current shape.",
      };
    }
    const parts = readFileSync(join(root, PARTS_STYLESHEET_PATH), "utf8");
    const floorless = [css, parts].flatMap(owedReadsWithoutFloor);
    if (floorless.length > 0)
      return {
        ok: false,
        message: `${floorless.length} read(s) of what is owed have no floor: ${floorless.join(" | ")}`,
        hint: `Outside every surface --part-owed-<side> is unset. Read it as "var(--part-owed-<side>, var(--chrome-pad-x))" in ${APP_STYLESHEET_PATH} and ${PARTS_STYLESHEET_PATH}.`,
      };
    const missing = paddersWithoutReset(css);
    const owing = paddersWithoutOwed(css);
    if (missing.length === 0 && owing.length === 0) return { ok: true };
    const owedMessage =
      owing.length === 0
        ? ""
        : `these @utility blocks pad a side of the inline axis without saying what is still owed inside them on that side: ${owing.join(", ")}`;
    const owedHint = `For each side padded, add "--part-owed-<side>: 0px;" in the block that pads, in ${APP_STYLESHEET_PATH} (see "PART RESET" there): the box moved its content in, so a follower inside it (a DataView's band, a table's rows, a Loading skeleton) must not pay the surface's inset on top. A box whose padding is room beside its content and not the inset (a band's room for the floating action bar) says "--part-owed-<side>: inherit" instead: the follower inside still pays. A box that pays what is owed itself (padding exactly var(--part-owed-<side>, var(--chrome-pad-x))) is named in a ":where(.<name>) > *" rule that says 0px.`;
    if (missing.length === 0)
      return { ok: false, message: owedMessage, hint: owedHint };
    return {
      ok: false,
      message: `these @utility blocks pad a side of the inline axis without resetting or publishing the surface parts' step-out distances of that side: ${missing.join(", ")}${owedMessage === "" ? "" : `; ${owedMessage}`}`,
      hint: `${owing.length === 0 ? "" : `${owedHint} `}For each side padded (start: left / inline-start; end: right / inline-end), add "--part-out-fill-<side>: 0px; --part-out-edge-<side>: 0px;" in the block that pads, in ${APP_STYLESHEET_PATH} (see "PART RESET" there). A padder that does not reset lets a Full below it overhang it. A region written as a utility says its own padding instead: "--part-out-edge-<side>" is, to the letter, the value its padding-inline gives that side. A box that steps out by var(--part-out-edge-<side>) and pads back exactly that says inherit for both. A box that reads the distance on itself and pads by another number (a control panel's row) says inherit for both and is named in a \":where(.<name>) > *\" rule that resets them to 0px.`,
    };
  },
};

/**
 * `surface-parts:no-spacing-in-feature-css` — the stylesheet half of the lint
 * rule `surface-parts/no-spacing-in-feature` (ESLint does not read CSS): a
 * plugin's own `.css` file declares no padding and no margin. Raw CSS is also
 * the one padder that cannot carry the step-out reset, so a part below such a
 * box overhangs it.
 *
 * `plugins/primitives` and `plugins/ui` exempt themselves (they own spacing);
 * an app not migrated yet carries one debt entry for its directory.
 *
 * No flaw: a stylesheet is free text; what feature code may not write in one
 * is checked rather than designed away.
 */
const noSpacingInFeatureCss: Check = {
  id: "surface-parts:no-spacing-in-feature-css",
  // Like the lint rule: test and e2e files are not part of the app's composition.
  outOfScope: ["test", "e2e"],
  description:
    "a plugin's own .css file declares no padding or margin (the stylesheet half of surface-parts/no-spacing-in-feature)",
  exemptable: {
    [CSS_RULE]:
      "declares padding or margin in its own stylesheet — a primitive that owns spacing, a declared local part, or an app not migrated to surface parts yet",
  },
  async run(ctx): Promise<CheckResult> {
    const repo = await ctx.repo();
    const exempt = await ctx.exempt(CSS_RULE);
    const offenders: string[] = [];
    const sheets = repo.glob("plugins/**/*.css");
    await Promise.all(
      sheets.map(async (path) => {
        const css = await repo.read(path);
        if (css === null) return;
        const found = spacingDeclarations(css);
        if (found.length === 0) return;
        if (exempt.skips(path)) return;
        const first = found[0]!;
        offenders.push(
          `${path}:${first.line} ${first.property}` +
            (found.length > 1 ? ` (+${found.length - 1} more)` : ""),
        );
      }),
    );
    if (offenders.length === 0) return { ok: true };
    return {
      ok: false,
      message: `${offenders.length} stylesheet(s) declare padding or margin in feature code:\n    ${offenders.sort().join("\n    ")}`,
      hint: 'Feature code states no inset: the edge of a surface is the surface\'s (PaneChrome layout, Part.Panel, Part.Card: plugins/primitives/plugins/css/plugins/surface-parts/CLAUDE.md), and content inside it needs none. Draw content with a shared component first: a DataView\'s gallery / list / masonry view (cover, title, line2, hover actions, a primary round action), Grid minCellWidth, Scroll axis="x", useHoverReveal / hoverRevealTarget, IconButton shape="pill", a tinted box Part.Card wash (more: the exhibits catalog and each plugin\'s CLAUDE.md reference). Only a component none of them draws that needs an inset of its own is a file of its own, declared a local part in the plugin\'s exempt/index.ts (`kind: "local-part"`, naming the shared parts it `tried`) for this rule and for surface-parts/no-spacing-in-feature.',
    };
  },
};

export default [paddersReset, noSpacingInFeatureCss, debtOnlyShrinks];
