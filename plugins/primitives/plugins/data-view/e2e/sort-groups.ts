// "Sort groups": picks each order of a grouped list and reads the groups the
// list then draws — on a live list served in a window (Jukebox's songs by
// genre) and on one held in memory, with nested groups (the prototypes by
// tag) — by mouse, by keyboard, across a reload, and on a phone-wide window.
//
//   ./equin run plugins/primitives/plugins/data-view/e2e/sort-groups.ts --out "$EQUIN_SCRATCH/sg"
import {
  arg,
  pathUrl,
  report,
  snap,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";
import type { Page } from "playwright";

export const e2e = {
  kind: "test",
  target: "build",
  // The picked order is saved with the view; a run ends on Manual.
  writes: true,
  run: {
    manual: ["arguments"],
    why: "Reads the user's own songs and prototypes, which a fresh deploy does not hold.",
  },
} satisfies E2eScript;

const out = arg("out", "/tmp/sort-groups");

interface Group {
  label: string;
  count: number;
}

/** The groups, in the order drawn; `roots`: those no other group holds. */
async function groupsOf(page: Page, roots: boolean): Promise<Group[]> {
  const drawn = await page.evaluate(() =>
    Array.from(
      document.querySelectorAll<HTMLElement>("[data-part~='dv.group-header']"),
    ).map((el) => ({
      x: Math.round(el.getBoundingClientRect().x),
      label:
        el.querySelector<HTMLElement>("[data-part~='dv.group-label']")
          ?.innerText ?? "",
      count: Number(
        (
          el.querySelector<HTMLElement>("[data-part~='dv.group-count']")
            ?.innerText ?? ""
        ).replace(/\D/g, ""),
      ),
    })),
  );
  const left = Math.min(...drawn.map((g) => g.x));
  return drawn
    .filter((g) => !roots || g.x === left)
    .map(({ label, count }) => ({ label, count }));
}

const labels = (groups: readonly Group[]) => groups.map((g) => g.label);
const named = (groups: readonly Group[]) =>
  groups.filter((g) => g.label !== "None");
const say = (groups: readonly Group[]) =>
  groups.map((g) => `${g.label} ${g.count}`).join(" · ");
const row = (page: Page, name: string) =>
  page.getByRole("radio", { name, exact: true });

async function openPanel(page: Page, trigger: RegExp) {
  await page.getByRole("button", { name: trigger }).first().click();
  await page.getByText("Sort groups", { exact: true }).waitFor();
}

/** Picks an order, closes the panel and lets the list settle. */
async function pick(page: Page, trigger: RegExp, name: string) {
  await openPanel(page, trigger);
  await row(page, name).click();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(1500);
}

const descending = (ns: readonly number[]) =>
  ns.every((n, i) => i === 0 || ns[i - 1]! >= n);
const alphabetical = (ls: readonly string[]) =>
  ls.every((l, i) => i === 0 || ls[i - 1]!.localeCompare(l) <= 0);

const SURFACES = [
  { name: "jukebox", path: "/jukebox/songs", trigger: /^Group by/ },
  { name: "prototypes", path: "/prototypes", trigger: /^View settings/ },
] as const;

await withBrowser(async (h) => {
  const r = report("DataView sort groups");
  const { page } = await h.session({
    viewport: { width: 1400, height: 1000 },
    colorScheme: "dark",
  });

  for (const { name, path, trigger } of SURFACES) {
    const read = () => groupsOf(page, true);
    await page.goto(pathUrl(path));
    await page.locator("[data-part~='dv.group-header']").first().waitFor();
    await page.waitForTimeout(2000);
    await pick(page, trigger, "Manual");
    const manual = await read();
    await snap(page, out, `${name}-manual`);
    r.ok(`${name}: grouped`, manual.length > 1, say(manual));

    await openPanel(page, trigger);
    await snap(page, out, `${name}-menu`);
    await page.keyboard.press("Escape");

    await pick(page, trigger, "Alphabetical");
    const byName = await read();
    await snap(page, out, `${name}-alphabetical`);
    r.ok(
      `${name}: alphabetical`,
      alphabetical(labels(named(byName))),
      say(byName),
    );

    await pick(page, trigger, "Number of items");
    const byCount = await read();
    await snap(page, out, `${name}-count`);
    r.ok(
      `${name}: most first`,
      descending(named(byCount).map((g) => g.count)),
      say(byCount),
    );
    r.ok(
      `${name}: the same groups in every order`,
      [byName, byCount].every(
        (gs) =>
          labels(gs).toSorted().join() === labels(manual).toSorted().join(),
      ),
    );

    await page.reload();
    await page.locator("[data-part~='dv.group-header']").first().waitFor();
    await page.waitForTimeout(2000);
    r.ok(
      `${name}: kept across a reload`,
      labels(await read()).join() === labels(byCount).join(),
    );

    // Keyboard alone: open, Tab / arrows to the order, choose it.
    const opener = page.getByRole("button", { name: trigger }).first();
    await opener.focus();
    await page.keyboard.press("Enter");
    await page.getByText("Sort groups", { exact: true }).waitFor();
    let reached = false;
    for (let i = 0; i < 60 && !reached; i++) {
      await page.keyboard.press("Tab");
      reached = await row(page, "Manual").evaluate(
        (el) => el === document.activeElement,
      );
    }
    r.ok(`${name}: the keyboard reaches an order`, reached);
    await page.keyboard.press("Space");
    await page.waitForTimeout(500);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(1500);
    r.ok(
      `${name}: chosen by keyboard, back to the user's order`,
      labels(await read()).join() === labels(manual).join(),
      say(await read()),
    );
  }

  // A phone-wide window folds the controls into one trigger.
  const { page: phone } = await h.session({
    viewport: { width: 390, height: 844 },
    colorScheme: "dark",
  });
  await phone.goto(pathUrl("/jukebox/songs"));
  await phone.locator("[data-part~='dv.group-header']").first().waitFor();
  await phone.waitForTimeout(2000);
  await phone
    .getByRole("button", { name: /^Group by/ })
    .first()
    .click();
  await phone.getByText("Sort groups", { exact: true }).waitFor();
  await phone.waitForTimeout(500);
  await row(phone, "Number of items").click();
  await phone.waitForTimeout(500);
  await snap(phone, out, "phone-menu");
  const clipped = await phone.evaluate(() => {
    const panel = document.querySelector("[role='dialog']");
    if (panel === null) return "no panel";
    const box = panel.getBoundingClientRect();
    return box.left < 0 || box.right > window.innerWidth ? "clipped" : null;
  });
  r.ok("phone: the panel fits", clipped === null, clipped ?? "");
  await row(phone, "Manual").click();
  await phone.waitForTimeout(1000);
  await r.finish();
});
