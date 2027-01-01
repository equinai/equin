// Smart and Unsorted tags on THIS checkout's deploy, against the live rows:
//
// 1. every Unsorted row of the tree is last under its parent, and its count is
//    the number of places in that tag alone; a tag with none has no row;
// 2. a place put directly in a tag that has sub-tags joins its Unsorted, and
//    picking that row shows it;
// 3. its price set by hand is a chip whose menu changes it, clears it ("No
//    price") and gives it back to Google;
// 4. closed by hand it reads Permanently closed; × takes it back;
// 5. a smart tag sent among its `tags` is refused.
//
// Makes one custom place and deletes it. Needs a tag with sub-tags.
//
// Usage:
//   ./equin run plugins/apps/plugins/places/plugins/places-map/e2e/smart-tags.ts \
//     [--out /tmp/places-smart]

import type { Page } from "playwright";
import {
  agentFetch,
  arg,
  pathUrl,
  snap,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";

export const e2e = {
  kind: "test",
  target: "build",
  writes: true,
  run: {
    manual: ["accounts", "stateful"],
    why: "Needs Google Maps and saved places with nested tags.",
  },
} satisfies E2eScript;

const out = arg("out", "/tmp/places-smart");
const NAME = `E2E smart ${Date.now()}`;

interface Tag {
  id: string;
  name: string;
  parentId: string | null;
  role: string | null;
  smart: string | null;
}
interface Place {
  id: string;
  tags: string[];
}

function expect(ok: boolean, what: string): void {
  if (!ok) throw new Error(what);
  console.log(`✓ ${what}`);
}

async function rows<T>(key: string): Promise<T[]> {
  const res = await agentFetch(`/api/resources/${key}`);
  if (!res.ok) throw new Error(`${key}: ${res.status} ${await res.text()}`);
  return ((await res.json()) as { value: T[] }).value;
}

function send(method: string, path: string, body?: unknown) {
  return agentFetch(path, {
    method,
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function patch(id: string, body: unknown): Promise<void> {
  const res = await send("PATCH", `/api/places/places/${id}`, body);
  if (!res.ok) throw new Error(`PATCH: ${res.status} ${await res.text()}`);
}

/** The places in `parentId` and none of its descendants — worked out here, not by the app's code. */
function directlyIn(parentId: string, tags: Tag[], places: Place[]): number {
  const under = new Set<string>();
  const walk = (id: string) => {
    for (const t of tags.filter((c) => c.parentId === id)) {
      under.add(t.id);
      walk(t.id);
    }
  };
  walk(parentId);
  if (under.size === 0) return 0;
  return places.filter(
    (p) => p.tags.includes(parentId) && !p.tags.some((id) => under.has(id)),
  ).length;
}

const treeRow = (page: Page, id: string) =>
  page.locator(`[data-tag-picker] [data-tree-id="${id}"]`);

async function countOf(page: Page, id: string): Promise<number> {
  const text = await treeRow(page, id).innerText();
  return Number(/(\d+)\s*$/.exec(text.trim())?.[1] ?? "0");
}

await withBrowser(async (h) => {
  const tags = await rows<Tag>("places.tags.all");
  const before = await rows<Place>("places.places.all");
  const parent = tags.find(
    (t) =>
      t.role === null &&
      t.smart === null &&
      tags.some((c) => c.parentId === t.id && c.smart === null),
  );
  if (parent === undefined) throw new Error("no tag with sub-tags");
  const priceTag = (level: number) => {
    const tag = tags.find((t) => t.smart === `price-${level}`);
    if (tag === undefined) throw new Error(`no tag holds price-${level}`);
    return tag;
  };
  const closedTag = tags.find((t) => t.smart === "closed");
  if (closedTag === undefined) throw new Error("no tag holds closed");

  const { page } = await h.session({
    viewport: { width: 1440, height: 1000 },
    colorScheme: "light",
  });
  await page.goto(pathUrl("/places"));
  await page
    .getByPlaceholder("Search or add places")
    .waitFor({ timeout: 60_000 });
  await treeRow(page, parent.id).waitFor({ timeout: 30_000 });
  await page.locator('[data-view-id="all"]').click();
  await page.waitForTimeout(1500);
  // Every tag unfolded, so every row is there to read.
  for (;;) {
    const folded = page
      .locator("[data-tag-picker]")
      .getByRole("button", { name: /^Expand/ })
      .first();
    if ((await folded.count()) === 0) break;
    await folded.click();
    await page.waitForTimeout(300);
  }
  await snap(page, out, "tree");

  let present = 0;
  for (const t of tags.filter((x) => x.role === null && x.smart === null)) {
    const want = directlyIn(t.id, tags, before);
    const row = treeRow(page, `unsorted:${t.id}`);
    const has = (await row.count()) > 0;
    if (has !== want > 0)
      throw new Error(`${t.name} › Unsorted: ${want} places, row ${has}`);
    if (!has) continue;
    present += 1;
    const got = await countOf(page, `unsorted:${t.id}`);
    if (got !== want)
      throw new Error(`${t.name} › Unsorted says ${got}, not ${want}`);
    console.log(`  ${t.name} › Unsorted ${got}`);
  }
  expect(true, `${present} Unsorted rows, each counting its places`);

  const made = await send("POST", "/api/places/custom-places", {
    name: NAME,
    lat: 48.8584,
    lng: 2.2945,
  });
  if (!made.ok) throw new Error(`create: ${made.status} ${await made.text()}`);
  const { id } = (await made.json()) as { id: string };
  try {
    await patch(id, { tags: [parent.id] });
    const unsortedId = `unsorted:${parent.id}`;
    const was = directlyIn(parent.id, tags, before);
    await treeRow(page, unsortedId).waitFor({ timeout: 10_000 });
    await page.waitForTimeout(1000);
    expect(
      (await countOf(page, unsortedId)) === was + 1,
      `the new place joins ${parent.name} › Unsorted (${was + 1})`,
    );
    const ids = await page
      .locator("[data-tag-picker] [data-tree-id]")
      .evaluateAll((els) => els.map((el) => el.getAttribute("data-tree-id")));
    const inside = new Set([parent.id]);
    for (const _ of tags)
      for (const t of tags)
        if (t.parentId !== null && inside.has(t.parentId)) inside.add(t.id);
    const last = Math.max(...[...inside].map((t) => ids.indexOf(t)));
    expect(ids.indexOf(unsortedId) > last, "Unsorted is last under its parent");

    await treeRow(page, unsortedId).click();
    await page
      .getByLabel(new RegExp(`^${was + 1} of \\d+ places shown$`))
      .waitFor({ timeout: 10_000 });
    expect(true, "picking it shows those places");
    await snap(page, out, "unsorted-picked");
    await page.getByRole("button", { name: "Clear", exact: true }).click();

    const refused = await send("PATCH", `/api/places/places/${id}`, {
      tags: [parent.id, closedTag.id],
    });
    expect(refused.status === 400, "a smart tag among `tags` is refused");

    await page.getByPlaceholder("Search or add places").fill(NAME);
    await page
      .getByText(NAME, { exact: true })
      .filter({ visible: true })
      .first()
      .click();
    await page.getByLabel("Note", { exact: true }).waitFor({ timeout: 15_000 });

    const chip = (name: string) =>
      page.getByRole("button", { name: `Price: ${name}`, exact: true });
    const choose = async (from: string, to: string | RegExp) => {
      await chip(from).click();
      await page.getByRole("menuitemradio", { name: to, exact: true }).click();
    };
    await patch(id, { smart: { price: 4 } });
    await chip(priceTag(4).name).waitFor({ timeout: 10_000 });
    await snap(page, out, "price-by-hand");
    await choose(priceTag(4).name, priceTag(2).name);
    await chip(priceTag(2).name).waitFor({ timeout: 10_000 });
    expect(true, "the price chip's menu changes the price");
    await choose(priceTag(2).name, "No price");
    await chip("No price").waitFor({ timeout: 10_000 });
    expect(true, "No price stays as a chip to undo it");
    await chip("No price").click();
    await snap(page, out, "price-menu");
    await page.getByRole("menuitemradio", { name: /^Automatic/ }).click();
    await chip("No price").waitFor({ state: "detached", timeout: 10_000 });
    expect(true, "Automatic gives it back to Google");

    await patch(id, { smart: { closed: true } });
    const uncloses = page.getByRole("button", {
      name: `Remove ${closedTag.name}`,
      exact: true,
    });
    await uncloses.waitFor({ state: "attached", timeout: 10_000 });
    await snap(page, out, "closed-by-hand");
    await uncloses.click({ force: true });
    await uncloses.waitFor({ state: "detached", timeout: 10_000 });
    expect(true, "closed by hand, then taken back");
    const [row] = (
      await rows<Place & { smartOverrides: object }>("places.places.all")
    ).filter((p) => p.id === id);
    expect(
      JSON.stringify(row?.smartOverrides) === "{}",
      "nothing of it is left on the place",
    );
  } finally {
    const gone = await send("DELETE", `/api/places/places/${id}`);
    if (!gone.ok) console.error(`cleanup: DELETE ${id} → ${gone.status}`);
  }
});
