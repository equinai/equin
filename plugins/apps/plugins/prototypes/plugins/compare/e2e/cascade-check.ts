// Checks ./cascade.ts against CDP on a real page: for a sample of the visible
// elements, where every property gets its value, as the one-pass read says it
// and as `CSS.getMatchedStylesForNode` does (slow: some half a second an
// element), must be the same.
//
//   ./equin run plugins/apps/plugins/prototypes/plugins/compare/e2e/cascade-check.ts \
//     [--path /jukebox/songs] [--count 40]
//
// Values compare with the whitespace, quotes and number spelling CSSOM
// normalises folded; which declaration wins, and where, compares exactly.

import { waitForScreenReady } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/plugins/page-ready/core";
import {
  numArg,
  pageUrl,
  report,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";
import {
  cascadeArg,
  cascadeInPage,
  cascadesOf,
  type CascadeAsk,
} from "./cascade";
import { markedNodes, tokenOwners, whileFramePaused } from "./part-metrics";
import {
  cdpCascade,
  lookupsOf,
  matchedStyles,
  SIDES,
  sourceOf,
  themePicks,
  type Cascade,
} from "./value-source";

export const e2e = {
  kind: "test",
  target: "build",
  writes: false,
  run: "auto",
} satisfies E2eScript;

const ATTR = "data-cascade-check";
const PROPS = [
  ...SIDES.flatMap((s) => [`padding-${s}`, `margin-${s}`, `border-${s}-width`]),
  ...["border-style", "border-color", "border-radius", "row-gap"],
  ...["column-gap", "width", "height", "min-height", "max-height"],
  ...["min-width", "max-width", "font-size", "font-weight", "line-height"],
  ...["font-family", "background-color", "letter-spacing", "text-transform"],
  ...["color", "box-shadow", "opacity"],
];

function markInPage(arg: { attr: string; count: number }): number {
  const all = [...document.querySelectorAll("body *")].filter((e) =>
    e.checkVisibility(),
  );
  const step = Math.max(1, all.length / arg.count);
  let n = 0;
  for (let i = 0; i < all.length && n < arg.count; i += step)
    all[Math.floor(i)]!.setAttribute(arg.attr, String(n++));
  return n;
}

const fold = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) =>
    typeof x === "string"
      ? x
          .toLowerCase()
          .replace(/["'\s]/g, "")
          .replace(/(^|[^\d.])0(\.\d)/g, "$1$2")
          .replace(/(^|[^\d.])0px/g, "$10")
          .replaceAll("rgba(0,0,0,0)", "#0000")
          .replaceAll("2.14748e+09px", "2147483647px")
      : x,
  );

await withBrowser(async (h) => {
  const r = report("cascade-check");
  const { page } = await h.session();
  await page.goto(pageUrl());
  await waitForScreenReady(page);
  const owners = await tokenOwners();
  await whileFramePaused(page, page.mainFrame(), async (cdp, evaluate) => {
    const n = await evaluate(markInPage, {
      attr: ATTR,
      count: numArg("count", 40),
    });
    const asks = Array.from({ length: n }, (_, i): CascadeAsk => ({
      key: String(i),
      attr: ATTR,
      mark: String(i),
      lookups: PROPS.flatMap((p) => lookupsOf(p)),
    }));
    let t = performance.now();
    const answer = await evaluate(cascadeInPage, cascadeArg(asks));
    const onePass = performance.now() - t;
    const ours = cascadesOf(asks, answer);
    const nodes = (await markedNodes(cdp, [ATTR])).get(ATTR)!;
    t = performance.now();
    const theirs = new Map<string, Cascade>();
    for (const { key } of asks)
      theirs.set(
        key,
        cdpCascade(await matchedStyles(cdp, nodes.get(key)!.nodeId)),
      );
    const perElement = performance.now() - t;
    const off: string[] = [];
    for (const { key } of asks)
      for (const prop of PROPS) {
        const read = (c: Cascade) => {
          const source = sourceOf(c, prop, owners);
          return { source, picks: source && themePicks(c, source, owners) };
        };
        const [a, b] = [read(ours.get(key)!), read(theirs.get(key)!)];
        if (fold(a) !== fold(b))
          off.push(
            `#${key} ${prop}\n    page ${JSON.stringify(a)}\n    CDP  ${JSON.stringify(b)}`,
          );
      }
    r.note(
      `${n} elements: one pass ${Math.round(onePass)} ms, CDP ${Math.round(perElement)} ms`,
    );
    r.ok(
      "every source is the one CDP gives",
      off.length === 0,
      `${off.length} of ${n * PROPS.length} differ:\n${off.slice(0, 400).join("\n")}`,
    );
  });
  await r.finish();
});
