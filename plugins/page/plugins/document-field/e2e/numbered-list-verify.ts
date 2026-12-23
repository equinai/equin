/**
 * A numbered list in the Rich document field, typed with real keys: the
 * numbers count up, and the page never stops answering.
 *
 * Why: a list line's number is written into the editor's DOM outside Lexical.
 * When its element was not marked as unmanaged, Lexical's MutationObserver
 * removed the text and committed an update, which wrote it again: a loop of
 * microtasks that froze the tab for good at the second item
 * (task-1798019831-snsqzx).
 *
 * On `document-field/mail-body` (its text already holds two numbered items):
 * open, place the caret, type a list with nested items, undo and redo; then
 * copy, cut and paste it with the keyboard: the HTML other apps get is real
 * lists, and a paste back keeps every item and its number.
 *
 * A freeze cannot hang the run: a guard in the page disconnects any
 * MutationObserver that is called LOOP_CALLS times with no timer in between,
 * and the script fails naming it.
 *
 *   ./equin run plugins/page/plugins/document-field/e2e/numbered-list-verify.ts
 */
import {
  boot,
  pathUrl,
  report,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";

export const e2e = {
  kind: "test",
  target: "build",
  writes: false,
  run: "auto",
} satisfies E2eScript;

const LOOP_CALLS = 2000;
const FIELD = '[contenteditable="true"][aria-label="Message"]:visible';
const r = report("document field — numbered lists");

await withBrowser(async (h) => {
  const { page } = await h.session({ label: "list" });
  await page.addInitScript((LOOP_CALLS) => {
    const w = window as unknown as { observerLoop: boolean };
    w.observerLoop = false;
    const Native = window.MutationObserver;
    window.MutationObserver = class extends Native {
      constructor(callback: MutationCallback) {
        let calls = 0;
        super((records, observer) => {
          if (calls++ === 0) setTimeout(() => (calls = 0), 0);
          if (calls > LOOP_CALLS) {
            w.observerLoop = true;
            observer.disconnect();
            return;
          }
          callback(records, observer);
        });
      }
    };
  }, LOOP_CALLS);

  page.setDefaultTimeout(5_000);
  await boot(page, pathUrl("/debug/exhibit-stage/document-field/mail-body"), {
    marker: FIELD,
    timeoutMs: 60_000,
    settleMs: 1000,
  });

  /** The numbered lines as drawn: their number and text. */
  const numbered = () =>
    page.evaluate(
      () =>
        new Promise<string[]>((done) =>
          setTimeout(
            () =>
              done(
                [
                  ...document.querySelectorAll(
                    '[data-block-type="numbered-list"]',
                  ),
                ].map((line) =>
                  [...line.children].map((c) => c.textContent).join(" "),
                ),
              ),
            100,
          ),
        ),
    );
  const looped = () =>
    page.evaluate(
      () => (window as unknown as { observerLoop: boolean }).observerLoop,
    );
  const step = async (name: string, expected: string[]) => {
    r.eq(`${name}: numbers`, await numbered(), expected);
    r.ok(`${name}: no observer loop`, !(await looped()));
  };

  const opened = ["1. draft the note", "2. send it round"];
  await step("open", opened);

  const field = page.locator(FIELD);
  await field.locator('[data-block-type="numbered-list"]').last().click();
  await step("caret placed", opened);

  await field.press("ControlOrMeta+a");
  await field.press("Backspace");
  await page.keyboard.type("1. one");
  await page.keyboard.press("Enter");
  await step("second item", ["1. one", "2. "]);

  await page.keyboard.type("two");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.type("nested");
  await page.keyboard.press("Enter");
  await page.keyboard.type("nested too");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.type("three");
  const typed = ["1. one", "2. two", "1. nested", "2. nested too", "3. three"];
  await step("nested", typed);

  // Every edit undone, then redone: the list goes and comes back whole.
  for (let i = 0; i < 30; i++) await page.keyboard.press("ControlOrMeta+z");
  await step("undone", opened);
  for (let i = 0; i < 30; i++)
    await page.keyboard.press("ControlOrMeta+Shift+z");
  await step("redone", typed);

  // What a copy or cut leaves on the clipboard, read off its own event.
  await page.evaluate(() => {
    const w = window as unknown as { clip: string };
    for (const type of ["copy", "cut"] as const)
      window.addEventListener(type, (e) => {
        w.clip = e.clipboardData!.getData("text/html");
      });
  });
  const clip = () =>
    page.evaluate(
      () =>
        new Promise<string>((done) =>
          setTimeout(
            () => done((window as unknown as { clip: string }).clip),
            100,
          ),
        ),
    );
  const whole =
    '<ol style="margin:0"><li>one</li><li>two<ol style="margin:0"><li>nested</li><li>nested too</li></ol></li><li>three</li></ol>';

  await field.press("ControlOrMeta+a");
  await field.press("ControlOrMeta+c");
  r.eq("copied HTML", await clip(), whole);

  await field.press("ControlOrMeta+x");
  r.eq("cut HTML", await clip(), whole);
  await step("cut", []);
  await field.press("ControlOrMeta+v");
  await step("pasted back", typed);

  // From the start of "nested too" to the end of "three".
  const text = (words: string) => field.getByText(words, { exact: true });
  await text("nested too").click({ position: { x: 0, y: 5 } });
  const three = (await text("three").boundingBox())!;
  await text("three").click({
    position: { x: three.width - 0.5, y: 5 },
    modifiers: ["Shift"],
  });
  r.eq(
    "selected mid-list",
    await page.evaluate(() => {
      const s = getSelection()!;
      return [s.anchorNode?.textContent, s.anchorOffset, s.focusOffset];
    }),
    ["nested too", 0, 5],
  );
  await page.keyboard.press("ControlOrMeta+c");
  r.eq(
    "copied from mid-list",
    await clip(),
    // Items 2 (nested) and 3: numbers that follow each other are one list.
    '<ol start="2" style="margin:0"><li>nested too</li><li>three</li></ol>',
  );
});

await r.finish();
