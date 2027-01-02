// A `boot()` whose marker never shows says what the page held, whatever kind
// of selector the marker is, and still says it when a part of the note fails.
//
// Drives small `data:` pages, so nothing here depends on an app's own screens.
//
// Usage: ./equin run plugins/framework/plugins/tooling/plugins/e2e-harness/e2e/boot-marker-verify.ts
import type { Page } from "playwright";
import { boot, withBrowser, type BootOptions } from "./browser";
import { report } from "./report";
import type { E2eScript } from "../core";

export const e2e = {
  kind: "test",
  target: "build",
  writes: false,
  run: "auto",
} satisfies E2eScript;

const HTML = `<!doctype html><title>stalled</title>
<p>Still here</p>
<button style="visibility:hidden;width:120px;height:40px">Enter equin</button>`;

/** The message `boot()` throws on the stalled page, or null when it did not. */
async function stall(page: Page, opts: BootOptions): Promise<string | null> {
  try {
    await boot(page, `data:text/html,${encodeURIComponent(HTML)}`, {
      timeoutMs: 5_000,
      ...opts,
    });
    return null;
  } catch (err) {
    if (err instanceof Error) return err.message;
    throw err;
  }
}

await withBrowser(async (h) => {
  const { context } = await h.session();
  const r = report("boot: a marker that never shows is explained");
  const cases: { name: string; opts: BootOptions; lines: string[] }[] = [
    {
      name: "a :has-text() marker, in the DOM but hidden",
      opts: { marker: 'button:has-text("Enter equin"), [data-none]' },
      lines: ["marker: 1 match(es), never visible (first box 120×40)"],
    },
    {
      name: "a plain CSS marker that matches nothing",
      opts: { marker: "[data-none]" },
      lines: ["marker: no element matches"],
    },
    {
      name: "a note whose describe() fails",
      opts: {
        marker: "[data-none]",
        describe: () => Promise.reject(new Error("no canvas")),
      },
      lines: [
        "marker: no element matches",
        "describe: (could not read: no canvas)",
      ],
    },
  ];
  await Promise.all(
    cases.map(async ({ name, opts, lines }) => {
      const message = await stall(await context.newPage(), opts);
      const expected = [
        `boot: ${opts.marker} not visible after 5000ms`,
        ...lines,
        'page text: "Still here"',
      ];
      r.ok(
        name,
        message !== null && expected.every((l) => message.includes(l)),
        message ?? "boot() did not throw",
      );
    }),
  );
  await r.finish();
});
