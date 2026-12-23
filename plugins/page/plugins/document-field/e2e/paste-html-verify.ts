/**
 * HTML pasted into the Rich document field with real keys, off a real
 * clipboard: a list from a web page, Google Docs or Word stays a list, one undo
 * takes the paste back, a plain text stays plain, and nothing the HTML
 * names is loaded or run.
 *
 * On `document-field/mail-body`. The clipboard is filled by a copy whose
 * content this script sets, with the hand-written samples the unit tests read
 * (`core/clipboard-samples.ts`), not captures from those apps.
 *
 *   ./equin run plugins/page/plugins/document-field/e2e/paste-html-verify.ts
 */
import {
  boot,
  pathUrl,
  report,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";
import {
  GOOGLE_DOCS_HTML,
  WEB_PAGE_HTML,
  WORD_HTML,
} from "../core/clipboard-samples";

export const e2e = {
  kind: "test",
  target: "build",
  writes: false,
  run: "auto",
} satisfies E2eScript;

const FIELD = '[contenteditable="true"][aria-label="Message"]:visible';
const r = report("document field — pasted HTML");

await withBrowser(async (h) => {
  const { page } = await h.session({ label: "paste" });
  const foreign: string[] = [];
  page.on("request", (q) => {
    if (/\.example\//.test(q.url())) foreign.push(q.url());
  });
  page.setDefaultTimeout(5_000);
  await boot(page, pathUrl("/debug/exhibit-stage/document-field/mail-body"), {
    marker: FIELD,
    timeoutMs: 60_000,
    settleMs: 1000,
  });
  const field = page.locator(FIELD);

  /** The blocks as drawn: indent, kind and text (a list line's marker first). */
  const drawn = () =>
    page.evaluate(
      (FIELD) =>
        new Promise<string[]>((done) =>
          setTimeout(
            () =>
              done(
                [
                  ...[...document.querySelectorAll<HTMLElement>(FIELD)]
                    .find((el) => el.offsetParent !== null)!
                    .querySelectorAll<HTMLElement>("[data-block-type]"),
                ]
                  .filter((el) => el.dataset.blockType !== "quote")
                  .map((el) => {
                    const depth = Math.round(
                      parseFloat(getComputedStyle(el).paddingInlineStart) / 24,
                    );
                    const text = [...el.children].some(
                      (c) => c.ariaHidden === "true",
                    )
                      ? [...el.children].map((c) => c.textContent).join(" ")
                      : el.innerText.trim();
                    return `${el.dataset.blockType === "code-block" ? "" : ">".repeat(depth)}${text}`;
                  }),
              ),
            100,
          ),
        ),
      FIELD.replace(":visible", ""),
    );

  /** Puts `flavours` on the clipboard, through a copy of the page's own. */
  const copy = async (flavours: Record<string, string>) => {
    await field.press("ControlOrMeta+a");
    await page.evaluate((flavours) => {
      window.addEventListener(
        "copy",
        (e) => {
          e.preventDefault();
          e.stopImmediatePropagation();
          for (const [type, data] of Object.entries(flavours))
            e.clipboardData!.setData(type, data);
        },
        { capture: true, once: true },
      );
    }, flavours);
    await field.press("ControlOrMeta+c");
  };
  const clear = async () => {
    await field.press("ControlOrMeta+a");
    await field.press("Backspace");
  };

  const SAMPLES: [string, string, string[]][] = [
    [
      "web page",
      WEB_PAGE_HTML,
      [
        "Packing list",
        "",
        "Take less than you think, see the list.",
        "",
        "• Clothes",
        ">1. socks",
        ">2. a rain coat",
        "• Papers",
        "",
        "One bag is enough.",
        "",
        "zip bag\n  --tight",
      ],
    ],
    [
      "Google Docs",
      GOOGLE_DOCS_HTML,
      [
        "Spring fair",
        "",
        "Doors open at nine, see the site.",
        "",
        "• Stalls",
        ">• Bread",
        ">• Honey",
        "• Music",
        "1. Set up",
        "2. Clean up",
      ],
    ],
    [
      "Word",
      WORD_HTML,
      [
        "1.1 Budget",
        "",
        "Costs for May and June, by Ana:",
        "",
        "• Rent",
        ">• office",
        ">• storage",
        "• Power",
        "",
        "Then:",
        "",
        "1. Sign",
        ">1. twice",
        "2. Send",
      ],
    ],
  ];
  for (const [name, html, blocks] of SAMPLES) {
    await copy({ "text/html": html, "text/plain": "plain" });
    await clear();
    await page.keyboard.type("before");
    await field.press("ControlOrMeta+a");
    await field.press("ControlOrMeta+v");
    r.eq(`${name}: pasted`, await drawn(), blocks);
    await field.press("ControlOrMeta+z");
    r.eq(`${name}: one undo`, await drawn(), ["before"]);
  }

  await copy({ "text/html": "<b>bold</b> words", "text/plain": "bold words" });
  await clear();
  await page.keyboard.type("a z");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ControlOrMeta+v");
  await page.keyboard.type("!");
  r.eq("words in a line", await drawn(), ["a bold words!z"]);

  // What "Paste as plain text" gives the page (headless Chromium has not its
  // shortcut): the plain text alone.
  await copy({ "text/plain": "* x\ny" });
  await clear();
  await page.keyboard.press("ControlOrMeta+v");
  r.eq("as plain text", await drawn(), ["* x", "y"]);

  // An image alone, then words, at the same caret.
  await copy({ "text/html": '<img src="https://track.example/i.png">' });
  await clear();
  await page.keyboard.type("a");
  await page.keyboard.press("ControlOrMeta+v");
  r.eq("an image alone", await drawn(), ["a"]);
  await page.keyboard.type("b");
  r.eq("then typing", await drawn(), ["ab"]);

  await copy({
    "text/html":
      '<p style="background:url(https://track.example/b.png)">x<img src="https://track.example/p.gif" onerror="window.pwned=1"></p><style>@import "https://track.example/s.css";</style><iframe src="https://track.example/f"></iframe><script>window.pwned=1</script>',
  });
  await clear();
  await page.keyboard.press("ControlOrMeta+v");
  r.eq("hostile HTML: its text", await drawn(), ["x"]);
  await page.waitForTimeout(500);
  r.eq("nothing it names was asked for", foreign, []);
  r.ok("nothing in it ran", await page.evaluate(() => !("pwned" in window)));
});

await r.finish();
