import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import type { Browser } from "playwright";
import { limitPages, PageLimit } from "./page-limit";

class FakePage extends EventEmitter {
  closed = false;
  constructor(private readonly from: FakePage | null = null) {
    super();
  }
  isClosed = () => this.closed;
  opener = async () => this.from;
  close(): void {
    this.closed = true;
    this.emit("close");
  }
}

class FakeContext extends EventEmitter {
  async newPage(): Promise<FakePage> {
    const page = new FakePage();
    this.emit("page", page);
    return page;
  }
}

class FakeBrowser {
  contexts = () => [];
  async newContext(): Promise<FakeContext> {
    return new FakeContext();
  }
}

function limited(max: number): FakeBrowser {
  const browser = new FakeBrowser();
  limitPages(browser as unknown as Browser, new PageLimit(max));
  return browser;
}

describe("pages open at once", () => {
  test("one over the limit is refused at once, and closing one makes room", async () => {
    const browser = limited(2);
    const a = await (await browser.newContext()).newPage();
    const context = await browser.newContext();
    await context.newPage();
    await expect(context.newPage()).rejects.toThrow("2 pages open");
    a.close();
    await context.newPage();
  });

  test("pages opened side by side count before they are there", async () => {
    const context = await limited(3).newContext();
    const all = await Promise.allSettled(
      Array.from({ length: 5 }, () => context.newPage()),
    );
    expect(all.filter((r) => r.status === "fulfilled")).toHaveLength(3);
  });

  test("a popup takes room without being refused", async () => {
    const context = await limited(2).newContext();
    const page = await context.newPage();
    context.emit("page", new FakePage(page));
    await Promise.resolve();
    await Promise.resolve();
    await expect(context.newPage()).rejects.toThrow("2 pages open");
  });
});
