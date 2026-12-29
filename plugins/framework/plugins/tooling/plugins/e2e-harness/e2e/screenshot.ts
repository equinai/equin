// Reusable Playwright capture for UI verification — a plain snapshot of a
// screen, or a before/after around an interaction (click a button, inspect the
// state it leaves).
//
// Usage:
//   ./equin run plugins/framework/plugins/tooling/plugins/e2e-harness/e2e/screenshot.ts \
//     [--path <route>] [--click <aria-label>] [--out <path>] [--color-scheme dark|light]
//
// --path names the screen: `--path /agents`. The deploy is not named at all in
// the ordinary case — with no target flag this opens the one THIS CHECKOUT
// published, at the root, so the bare command screenshots the app you just
// built. There is no hostname to substitute by hand and no way to land on
// somebody else's app by guessing one: a checkout that has published nothing
// gets a refusal naming the fix, never a plausible-looking URL.
//
// To reach a deploy that is not this checkout's own app:
//   --composition sonata                  a composition this checkout published
//   --url http://<ns>.localhost:<port>/…    any deploy, path included (its origin
//                                         says which deploy, its path which
//                                         screen; --base / --origin are aliases)
//
// The capture waits for the page to be RENDERED, not for a fixed time: it
// re-captures until the screen is more than one flat colour (an app still
// booting is its bare background — the "black screenshot"), then for network
// idle and for no visible `aria-busy` loader (`busy.ts`), then `--wait` more
// for post-paint settling. A page that never paints
// within the deadline fails the run (exit 1) instead of handing back a black
// PNG that reads as evidence; so does any capture `snap()` finds blank.
//
// By default the screenshot shows what the user sees: the app in their own
// colour-mode settings, and the host OS appearance (macOS dark/light) for a
// `colorMode: "system"` app. Pass `--color-scheme dark|light` to show the app in
// that scheme instead, whatever its settings — for this capture only, no
// setting written (the pages open with `?color-scheme=`); a page that still draws
// the other scheme (an app whose theme has no palette for it) fails the run,
// naming the app, instead of writing a mislabelled PNG. Other flags: --wait <ms> (extra
// settle after the page has painted, default 1000), --viewport <WxH>, --touch
// (a phone: touch screen, no hover), --headed (real Chrome, no window), --watch.
//
// Example:
//   ./equin run plugins/framework/plugins/tooling/plugins/e2e-harness/e2e/screenshot.ts \
//     --path /agents/c/<id> \
//     --click "Design docs" \
//     --out /tmp/docs
//
// Produces `<out>-before.png` and (if --click) `<out>-after.png`, and logs
// the matched button's state (disabled, aria-pressed, text). Copy and adapt
// for richer flows (multi-click, assertions, etc.).

import type { Locator } from "playwright";
import { arg, flag, numArg } from "./args";
import { isAppDocument, pageUrl } from "./target";
import { withBrowser } from "./browser";
import { detectOsColorScheme, type ColorScheme } from "./color-scheme";
import { snap } from "./shots";
import {
  drawnColorScheme,
  hexColor,
  schemeMismatch,
  waitForScreenReady,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/plugins/page-ready/core";
import type { E2eScript } from "../core";

export const e2e = {
  kind: "tool",
  target: "build",
  writes: false,
  run: {
    manual: ["arguments"],
    why: "Generic capture whose route/click/out the caller chooses.",
  },
} satisfies E2eScript;

const url = pageUrl();
const click = arg("click");
const out = arg("out", "/tmp/screenshot");
const waitMs = numArg("wait", 1000);
const viewportRaw = arg("viewport", "1400x900").split("x").map(Number);
const viewport = {
  width: viewportRaw[0] ?? 1400,
  height: viewportRaw[1] ?? 900,
};
const forcedScheme = arg("color-scheme") as ColorScheme | undefined;
if (forcedScheme !== undefined && !["dark", "light"].includes(forcedScheme))
  throw new Error(`--color-scheme takes dark or light, not "${forcedScheme}"`);
const colorScheme = forcedScheme ?? detectOsColorScheme();

console.log(`url:          ${url}`);
console.log(`color-scheme: ${colorScheme}`);

await withBrowser(async (h) => {
  const { page } = await h.session({
    viewport,
    colorScheme,
    appColorScheme: forcedScheme,
    touch: flag("touch"),
  });

  await page.goto(url, { waitUntil: "domcontentloaded" });
  // Painted (not one flat colour), network idle, no `aria-busy` loader — the
  // one readiness rule, shared with the agent browser's capturePair.
  const ready = await waitForScreenReady(page);
  if (ready.kind === "blank") {
    console.error(
      `page never painted: still one flat colour (${hexColor(ready.color)}) ` +
        `after ${ready.waitedMs}ms — the app did not render`,
    );
    await snap(page, out, "before", { allowBlank: true });
    process.exitCode = 1;
    return;
  }
  console.log(`painted after ${ready.paintedAfterMs}ms`);
  if (ready.stillBusy.length > 0) {
    console.error(
      `STILL-LOADING after ${ready.busyWaitedMs}ms — capturing anyway: ${ready.stillBusy.join(" | ")}`,
    );
  }
  await page.waitForTimeout(waitMs);
  // A forced scheme only stamps the scopes, and never a single-scheme app's
  // (`colorMode: { only }`); an app or theme with no palette for it still
  // draws its own (page-ready's drawnColorScheme). Refused, not
  // written: a dark picture labelled light was taken for evidence.
  // Only where the flag was stamped (`appColorScheme`: the app's own origin);
  // a prototype's content host gets the emulated OS appearance alone.
  if (forcedScheme !== undefined && isAppDocument(page.url())) {
    const mismatch = schemeMismatch(forcedScheme, await drawnColorScheme(page));
    if (mismatch !== null) {
      console.error(`WRONG-SCHEME: ${mismatch}`);
      process.exitCode = 1;
      return;
    }
  }
  if (!(await snap(page, out, "before")).ok) process.exitCode = 1;

  if (!click) return;

  // A "clickable" is anything button-shaped: plain buttons, but also
  // SegmentedControl options (role=radio), tabs, and toggle chips — a <button>
  // with an overriding role is invisible to getByRole("button").
  const roles = ["button", "radio", "tab", "menuitem", "switch"] as const;
  // Poll instead of sampling once: on a cold boot the app can take longer than
  // the fixed --wait to first paint, and a single count() check reads as
  // "no such button" when the truth is "not booted yet".
  const deadline = performance.now() + 20_000;
  let btn: Locator | null = null;
  while (!btn && performance.now() < deadline) {
    for (const role of roles) {
      // exact: getByRole's default name match is substring, which happily
      // "matches" any long text that merely contains the label.
      const candidate = page.getByRole(role, { name: click, exact: true });
      if ((await candidate.count()) > 0) {
        btn = candidate;
        break;
      }
    }
    if (!btn) await page.waitForTimeout(500);
  }
  if (!btn) {
    console.error(`no clickable (${roles.join("/")}) matched "${click}"`);
    process.exitCode = 1;
    return;
  }

  const first = btn.first();
  console.log("clickable:", {
    role: await first.evaluate(
      (el) => el.getAttribute("role") ?? el.tagName.toLowerCase(),
    ),
    disabled: await first.isDisabled(),
    pressed: await first.getAttribute("aria-pressed"),
    checked: await first.getAttribute("aria-checked"),
    text: (await first.innerText()).slice(0, 80),
  });
  await first.click();
  await page.waitForTimeout(1500);
  if (!(await snap(page, out, "after")).ok) process.exitCode = 1;
});
