/**
 * What the page was showing when `boot()` gave up on its marker.
 *
 * A bare Playwright `waitFor` timeout says only that the selector never became
 * visible — not whether the app was still loading (a spinner up, a request in
 * flight), had rendered the element at a zero-size box, or had settled on
 * something else entirely (an error, "not found"). Those call for different
 * fixes, and a flake that passes on the next run leaves nothing else to go on.
 * So the timeout is re-thrown carrying the page's state at that moment, plus
 * whatever the caller knows how to read about its own app (`describe`).
 *
 * The note explains the failure, it never replaces it: each signal is read on
 * its own and for a bounded time, and one that cannot be read says why on its
 * own line, beside the ones that could.
 */
import type { Page } from "playwright";
import { withDeadline } from "@plugins/packages/plugins/deadline/core";
import {
  busyRegions,
  inflightUrls,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/plugins/page-ready/core";

/**
 * How long one signal may take to read. Playwright's `evaluate` has no timeout
 * of its own, and a page whose main thread is stuck never answers one.
 */
const SIGNAL_BUDGET_MS = 10_000;

/**
 * Wait for `marker` to be visible; on a timeout, throw what the page was
 * showing instead (`describeBootStall`) — a bare "waitFor timed out" cannot
 * tell a slow cold boot from a page stuck on something else.
 */
export async function waitForMarker(
  page: Page,
  marker: string,
  timeoutMs: number,
  describe?: (page: Page) => Promise<string>,
  signalBudgetMs = SIGNAL_BUDGET_MS,
): Promise<void> {
  try {
    await page
      .locator(marker)
      .first()
      .waitFor({ state: "visible", timeout: timeoutMs });
  } catch (err) {
    if (!(err instanceof Error) || err.name !== "TimeoutError") throw err;
    const seen = await describeBootStall(
      page,
      marker,
      describe,
      signalBudgetMs,
    );
    throw new Error(
      `boot: ${marker} not visible after ${String(timeoutMs)}ms\n  ${seen.join("\n  ")}`,
      { cause: err },
    );
  }
}

/** How the page looked: one line per signal, ready to print. Never rejects. */
async function describeBootStall(
  page: Page,
  marker: string,
  describe: ((page: Page) => Promise<string>) | undefined,
  budgetMs: number,
): Promise<string[]> {
  const signal = async (
    name: string,
    read: () => Promise<string>,
  ): Promise<string> => {
    try {
      return await withDeadline(
        read(),
        budgetMs,
        () => new Error(`no answer within ${String(budgetMs)}ms`),
      );
    } catch (err) {
      return `${name}: (could not read: ${err instanceof Error ? err.message : String(err)})`;
    }
  };
  const inflight = inflightUrls(page);
  const networkLine =
    inflight === null
      ? []
      : [
          inflight.length === 0
            ? "network: nothing in flight"
            : `network: ${String(inflight.length)} request(s) in flight: ${inflight.slice(0, 5).join(", ")}`,
        ];
  const [markerSeen, loading, text, own] = await Promise.all([
    signal("marker", () => markerLine(page, marker)),
    signal("loading", async () => {
      const busy = await busyRegions(page);
      return busy.length === 0
        ? "loading: nothing aria-busy on the page"
        : `loading: ${String(busy.length)} aria-busy region(s): ${busy.slice(0, 5).join(" | ")}`;
    }),
    signal("page text", async () => {
      const raw = await page.evaluate(() => document.body.innerText);
      const text = raw.replace(/\s+/g, " ").trim();
      const shown = text.length > 300 ? `${text.slice(0, 300)}…` : text;
      return `page text: ${shown === "" ? "(empty)" : `"${shown}"`}`;
    }),
    describe ? signal("describe", () => describe(page)) : Promise.resolve(null),
  ]);
  return [
    `url: ${page.url()}`,
    markerSeen,
    loading,
    ...networkLine,
    text,
    ...(own === null ? [] : [own]),
  ];
}

/**
 * What the marker matches. Asked of the same Playwright locator the wait used:
 * a marker may be any Playwright selector (`:has-text()`, `text=`), which the
 * page's own `querySelectorAll` cannot parse.
 */
async function markerLine(page: Page, marker: string): Promise<string> {
  const seen = await page.locator(marker).evaluateAll((els) => {
    const r = els[0]?.getBoundingClientRect();
    return {
      matches: els.length,
      firstBox: r
        ? `${String(Math.round(r.width))}×${String(Math.round(r.height))}`
        : "?",
    };
  });
  return seen.matches === 0
    ? "marker: no element matches"
    : `marker: ${String(seen.matches)} match(es), never visible (first box ${seen.firstBox})`;
}
