import type { Browser, BrowserContext, Page } from "playwright";
import { E2E_BROWSER_CORES } from "@plugins/infra/plugins/host/plugins/host-admission/core";

/**
 * The most pages one script may have open at once, over all its browsers: one
 * per core its `e2e` slot is sized for. The slot bounds how many scripts drive
 * browsers, this what each puts on it: on 2027-01-02 scripts opening 8 pages
 * each slowed main, and of 151 recorded runs no other had more than 4.
 */
export const MAX_OPEN_PAGES = E2E_BROWSER_CORES;

/**
 * Counts pages against a limit. One over it is REFUSED, never queued: a script
 * that opens pages in pairs and waits for the second would hold its first for
 * ever, and so would every other pair.
 */
export class PageLimit {
  private readonly open = new Set<Page>();
  private opening = 0;

  constructor(readonly max: number) {}

  /** Open a page through `create`, or throw when `max` are open already. */
  async add(create: () => Promise<Page>): Promise<Page> {
    if (this.open.size + this.opening >= this.max)
      throw new Error(
        `This script already has ${this.max} pages open, the most one run may hold at once. ` +
          "Close one first (`await context.close()`), or go through them a few at a time. " +
          "More at once slows every page here and the user's own app.",
      );
    this.opening++;
    try {
      const page = await create();
      this.track(page);
      return page;
    } finally {
      this.opening--;
    }
  }

  /** Count a page the app opened itself (a popup): it takes room, unasked. */
  track(page: Page): void {
    if (page.isClosed() || this.open.has(page)) return;
    this.open.add(page);
    page.once("close", () => this.open.delete(page));
  }
}

const runLimit = new PageLimit(MAX_OPEN_PAGES);

/**
 * Hold every page `browser` opens to the run's limit, however the script opens
 * it: `h.session()`, or `browser.newContext()` / `context.newPage()` itself
 * (`browser.newPage()` goes through both).
 */
export function limitPages(browser: Browser, limit = runLimit): void {
  const limitContext = (context: BrowserContext): void => {
    const newPage = context.newPage.bind(context);
    context.newPage = () => limit.add(newPage);
    context.on("page", (page) => {
      // A popup names its opener; a page of `newPage` has none and is counted
      // there. One that closed before it could be asked takes no room.
      page.opener().then(
        (opener) => {
          if (opener !== null) limit.track(page);
        },
        (err: unknown) => {
          if (!page.isClosed()) throw err;
        },
      );
    });
  };
  for (const context of browser.contexts()) limitContext(context);
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (options) => {
    const context = await newContext(options);
    limitContext(context);
    return context;
  };
}
