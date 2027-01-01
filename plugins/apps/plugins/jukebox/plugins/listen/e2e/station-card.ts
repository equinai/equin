/**
 * A station card is one link with a Play button of its own inside: the card
 * rises and brightens under the pointer without flickering on its bottom edge,
 * opens its tag from anywhere on it and from the keyboard (its ring drawn on
 * the card), and Play, reached by the pointer or by Tab, starts the station
 * without opening it. The play queue is put back as it was.
 *
 *   ./equin run plugins/apps/plugins/jukebox/plugins/listen/e2e/station-card.ts [--out <prefix>]
 */
import {
  arg,
  openDeployDb,
  pathUrl,
  report,
  snap,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";

export const e2e = {
  kind: "test",
  target: "build",
  writes: true,
  run: {
    manual: ["stateful"],
    why: "Needs a library with tagged songs; starts the shared play queue and puts it back.",
  },
} satisfies E2eScript;

const OUT = arg("out", "/tmp/jukebox-station-card");

type Playback = { queue: unknown; active: unknown };

await withBrowser(async (h) => {
  const r = report("jukebox — a station card");
  const db = openDeployDb();
  const [before] = await db.query<Playback>(
    "SELECT queue, active FROM jukebox_playback",
  );
  const { page } = await h.session({ viewport: { width: 1400, height: 900 } });
  const card = page.locator(".part-card[data-activates]").first();
  const hit = card.locator("> button");
  const play = card.getByRole("button", { name: /^Shuffle / });
  const home = async () => {
    await page.goto(pathUrl("/jukebox"));
    await card.waitFor();
    await page.mouse.move(2, 2);
    await page.waitForTimeout(400);
  };
  const look = () =>
    card.evaluate((el) => {
      const s = getComputedStyle(el);
      return {
        border: s.borderTopColor,
        translate: s.translate,
        outline: `${s.outlineStyle} ${s.outlineWidth}`,
        top: el.getBoundingClientRect().top,
      };
    });
  const onTag = () => /\/jukebox\/tag\//.test(page.url());

  try {
    await home();
    const rest = await look();
    await snap(page, OUT, "rest");
    const box = await card.boundingBox();
    if (box === null) throw new Error("no station card box");

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(400);
    const hovered = await look();
    await snap(page, OUT, "hover");
    r.ok(
      "the pointer brightens the border and lifts the card by 1px",
      hovered.border !== rest.border && rest.top - hovered.top === 1,
      JSON.stringify({ rest, hovered }),
    );

    // A plain button, or a field's label, a caller drops in the body answers
    // the pointer itself,
    // while the hover-revealed Play takes none until the card is hovered.
    await page.mouse.move(2, 2);
    await page.waitForTimeout(300);
    const pointer = await card.evaluate((el) => {
      const region = el.querySelector(".part-region")!;
      const takes = (tag: "button" | "label") => {
        const plain = document.createElement(tag);
        plain.textContent = "plain";
        region.append(plain);
        const b = plain.getBoundingClientRect();
        const top = document.elementFromPoint(b.left + 2, b.top + 2);
        plain.remove();
        return top === plain;
      };
      const plainHit = takes("button");
      const labelHit = takes("label");
      const hidden = [...region.querySelectorAll("button")].map(
        (b) => getComputedStyle(b).pointerEvents,
      );
      return { plainHit, labelHit, hidden };
    });
    r.ok(
      "a plain button and a label in the body are hit, the hidden Play is not",
      pointer.plainHit &&
        pointer.labelHit &&
        pointer.hidden.every((p) => p === "none"),
      JSON.stringify(pointer),
    );

    // The card's last pixel row, which the lift uncovers.
    await page.mouse.move(box.x + 60, box.y + box.height - 0.5);
    const tops = await card.evaluate(async (el) => {
      const seen: number[] = [];
      for (let i = 0; i < 40; i++) {
        await new Promise(requestAnimationFrame);
        seen.push(el.getBoundingClientRect().top);
      }
      return seen.slice(20);
    });
    r.ok(
      "the lift holds with the pointer on the bottom edge",
      tops.every((t) => t === hovered.top),
      JSON.stringify([...new Set(tops)]),
    );

    // The corner of the card's border box, its picture, and its words.
    const spots = [
      ["the edge", 0.5, box.height / 2],
      ["the picture", box.width / 3, box.height / 3],
      ["the name", 24, box.height - 40],
    ] as const;
    for (const [what, dx, dy] of spots) {
      await home();
      await page.mouse.click(box.x + dx, box.y + dy);
      await page.waitForTimeout(500);
      r.ok(`a click on ${what} opens the tag`, onTag(), page.url());
    }

    await home();
    await page.keyboard.press("Tab");
    for (let i = 0; i < 80; i++) {
      if (await hit.evaluate((el) => el === document.activeElement)) break;
      await page.keyboard.press("Tab");
    }
    const focused = await look();
    await snap(page, OUT, "focus");
    r.ok(
      "Tab reaches the card, and the card draws the ring",
      focused.outline === "solid 2px",
      JSON.stringify(focused),
    );
    await page.keyboard.press("Tab");
    r.ok(
      "the next Tab reaches its Play, alone ringed",
      (await play.evaluate((el) => el === document.activeElement)) &&
        (await look()).outline !== "solid 2px",
    );
    await page.waitForTimeout(300);
    r.ok(
      "the focused Play is shown",
      await play.evaluate((el) => {
        for (let n: Element | null = el; n !== null; n = n.parentElement)
          if (getComputedStyle(n).opacity === "0") return false;
        return true;
      }),
    );
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(500);
    r.ok("Enter on the card opens the tag", onTag(), page.url());

    for (const how of ["click", "Enter"] as const) {
      await home();
      await db.query("UPDATE jukebox_playback SET active = null");
      const [mark] = await db.query<{ revision: number }>(
        "SELECT revision FROM jukebox_playback",
      );
      if (how === "click") {
        await card.hover();
        await play.click();
      } else {
        await play.focus();
        await page.keyboard.press("Enter");
      }
      let started = false;
      for (let i = 0; i < 25 && !started; i++) {
        await page.waitForTimeout(200);
        const [now] = await db.query<{ revision: number }>(
          "SELECT revision FROM jukebox_playback",
        );
        started = now?.revision !== mark?.revision;
      }
      r.ok(`Play by ${how} starts the station`, started);
      r.ok(`Play by ${how} does not open the tag`, !onTag(), page.url());
    }
  } finally {
    await page.close();
    if (before !== undefined) {
      await db.query(
        `UPDATE jukebox_playback
         SET queue = $1, active = $2, revision = revision + 1`,
        [JSON.stringify(before.queue), JSON.stringify(before.active)],
      );
    }
  }
});
