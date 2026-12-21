// Plays Flashcards end to end on this checkout's deploy, as a user would,
// keys only (plan research/2026-12-11-apps-flashcards.md, step 8):
//
//   1. home: the deck card's Play starts a round and opens it;
//   2. the round's first card is missed (Space shows it, 1 answers Again),
//      the rest answered Good (Space, then 3 / →); the missed card must
//      come back after 2 to 4 other cards (or last, when fewer are left);
//   3. a reload mid-round lands on the same card with the same segments;
//   4. Space on a control reached by keyboard (Tab to Settings) is that
//      control's: the settings open, the card is NOT revealed; Esc closes;
//   5. the finish screen: "N cards done", "1 took more than one try", the
//      missed card listed, "The 1 you missed are in the next round";
//   6. each of New cards, Mix and Rehearse continues from a finish screen:
//      the new round opens and holds the round's miss, with cards the
//      mode promises (New: never seen in this direction; Rehearse: only the
//      miss when nothing else rests over). Each continued round is played
//      the same way (its first card missed) so the next mode has a miss to
//      ask.
//
// Usage:
//   ./equin run plugins/apps/plugins/flashcards/plugins/round/e2e/round-verify.ts [--headed]
//
// Mutates the worktree database (never main's: openDeployDb refuses it):
// four rounds, their answers and the memory they move. The deck's settings
// (round size) are put back before the verdict.

import {
  agentFetch,
  boot,
  onBeforeFinish,
  openDeployDb,
  pathUrl,
  report,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";
import type { Page } from "playwright";

export const e2e = {
  kind: "test",
  target: "build",
  writes: true,
  run: {
    manual: ["stateful"],
    why: "Plays four rounds on the worktree deck: moves its cards' memory and needs a deck with a picked section.",
  },
} satisfies E2eScript;

const r = report("flashcards round");
const db = openDeployDb();

const ROUND_SIZE = 6;
const CARD = ".fc-card";
const DONE = ".fc-done";

interface DeckRow extends Record<string, unknown> {
  id: string;
  name: string;
  round_size: number;
  direction: string;
}

const [deck] = await db.query<DeckRow>(
  `select d.id, d.name, d.round_size,
          array_to_string(array(select jsonb_array_elements_text(d.show_faces) order by 1), ',')
            || '>' ||
          array_to_string(array(select jsonb_array_elements_text(d.recall_faces) order by 1), ',') as direction
     from flashcards_decks d
    where jsonb_array_length(d.picked_node_ids) > 0
    order by d.created_at limit 1`,
);
if (deck === undefined)
  throw new Error("no deck with a picked section in this worktree's database");
r.note(`deck ${deck.name} (${deck.id}), direction ${deck.direction}`);

async function patchDeck(body: Record<string, unknown>): Promise<void> {
  const res = await agentFetch(`/api/flashcards/decks/${deck!.id}/settings`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok)
    throw new Error(`PATCH deck settings → ${res.status}: ${await res.text()}`);
}
onBeforeFinish(async () => {
  await patchDeck({ roundSize: deck.round_size });
  await db.close();
});
await patchDeck({ roundSize: ROUND_SIZE });

const roundOf = (page: Page): string => {
  const m = /\/flashcards\/round\/([^/;?#]+)/.exec(page.url());
  if (m === null) throw new Error(`not on a round: ${page.url()}`);
  return m[1]!;
};

async function items(roundId: string): Promise<string[]> {
  const [row] = await db.query<{ items: string[] }>(
    "select items from flashcards_rounds where id = $1",
    [roundId],
  );
  if (row === undefined) throw new Error(`no round ${roundId}`);
  return row.items;
}

async function answers(roundId: string) {
  return db.query<{ seq: number; card_id: string; answer: string }>(
    "select seq, card_id, answer from flashcards_answers where round_id = $1 order by seq",
    [roundId],
  );
}

/** Wait until the round holds `n` answers (the key's write landed). */
async function waitAnswers(roundId: string, n: number) {
  for (let i = 0; i < 100; i++) {
    const a = await answers(roundId);
    if (a.length >= n) return a;
    await new Promise((res) => setTimeout(res, 100));
  }
  throw new Error(`round ${roundId}: answer ${n} never recorded`);
}

/** The cards in this direction never answered before `before` (a round's start). */
async function seenBefore(cardIds: readonly string[], before: string) {
  const rows = await db.query<{ card_id: string }>(
    `select card_id from flashcards_memory
      where direction = $1 and card_id = any($2) and last_answered_at < $3`,
    [deck!.direction, [...cardIds], before],
  );
  return new Set(rows.map((x) => x.card_id));
}

/**
 * Play the round on screen to its end with the keys: the first card
 * missed, every other one right. Checks the miss comes back a few cards
 * later; with `reloadAt`, reloads after that many answers. Returns the
 * missed card.
 */
async function playRound(
  page: Page,
  label: string,
  { reloadAt }: { reloadAt?: number } = {},
): Promise<string> {
  const roundId = roundOf(page);
  const queue = await items(roundId);
  r.note(`${label}: round ${roundId}, ${queue.length} cards`);
  let n = 0;
  let missed: string | null = null;
  for (;;) {
    if ((await page.locator(DONE).count()) > 0) break;
    await page.locator(CARD).first().waitFor();
    await page.keyboard.press("Space");
    await page.locator(`${CARD}[data-revealed]`).waitFor();
    await page.keyboard.press(n === 0 ? "1" : n % 2 === 0 ? "3" : "ArrowRight");
    n++;
    const a = await waitAnswers(roundId, n);
    if (n === 1) missed = a[0]!.card_id;
    if (n === reloadAt) {
      const segs = await page.locator(".fc-segs i[data-state]").count();
      await page.reload();
      await page.locator(`${CARD}, ${DONE}`).first().waitFor();
      r.eq(
        `${label}: a reload keeps the cleared segments`,
        await page.locator(".fc-segs i[data-state]").count(),
        segs,
      );
      r.eq(
        `${label}: a reload keeps the answers`,
        (await answers(roundId)).length,
        n,
      );
    }
    await page
      .locator(`${CARD}:not([data-revealed]), ${DONE}`)
      .first()
      .waitFor();
    if (n > queue.length * 2) throw new Error(`${label}: the round never ends`);
  }
  const all = await answers(roundId);
  const back = all.findIndex((a, i) => i > 0 && a.card_id === missed);
  const others = queue.length - 1;
  const between = back - 1;
  r.ok(
    `${label}: the missed card comes back a few cards later`,
    back > 0 &&
      ((between >= 2 && between <= 4) || (between < 2 && between === others)),
    `back at answer ${back}, after ${between} other cards (${others} others in the round)`,
  );
  r.eq(
    `${label}: every card answered right once, the miss twice`,
    all.length,
    queue.length + 1,
  );
  return missed!;
}

async function checkFinish(page: Page, label: string, total: number) {
  await page.locator(DONE).waitFor();
  r.eq(
    `${label}: finish title`,
    (await page.locator(".fc-done-title").innerText()).trim(),
    `${total} cards done`,
  );
  r.eq(
    `${label}: finish says the miss`,
    (await page.locator(".fc-done-sum").innerText()).trim(),
    "1 took more than one try",
  );
  r.eq(
    `${label}: the missed card is listed`,
    await page.locator(".fc-missed-card").count(),
    1,
  );
  r.eq(
    `${label}: the finish screen promises the miss is in the next round`,
    (await page.locator(".fc-next-note").innerText()).trim(),
    "The 1 you missed are in the next round",
  );
}

/** Continue from the finish screen with `mode`; returns the new round's id. */
async function continueWith(page: Page, name: string): Promise<string> {
  const before = roundOf(page);
  await page.locator(".fc-mode", { hasText: name }).click();
  await page.waitForURL((u) => !u.pathname.endsWith(before), {
    timeout: 15_000,
  });
  await page.locator(CARD).first().waitFor();
  return roundOf(page);
}

await withBrowser(async ({ session }) => {
  const { page, captured } = await session({
    viewport: { width: 1280, height: 860 },
  });

  // 1. home → Play
  await boot(page, pathUrl("/flashcards"), { marker: ".fc-deck .fc-play" });
  await page
    .locator(".fc-deck", { hasText: deck.name })
    .locator(".fc-play")
    .click();
  await page.waitForURL(/\/flashcards\/round\//, { timeout: 15_000 });
  await page.locator(CARD).first().waitFor();
  r.ok("Play opens a round", true, roundOf(page));

  // 4. Space on a control reached by keyboard is the control's.
  const settings = page.locator('[aria-label="Settings"]');
  for (
    let i = 0;
    i < 6 && !(await settings.evaluate((el) => el === document.activeElement));
    i++
  )
    await page.keyboard.press("Tab");
  r.ok(
    "Tab reaches the Settings button",
    await settings.evaluate((el) => el === document.activeElement),
  );
  await page.keyboard.press("Space");
  await page.locator(".fc-side[data-open]").waitFor();
  r.eq(
    "Space on the focused Settings button opens the settings, not the answer",
    await page.locator(`${CARD}[data-revealed]`).count(),
    0,
  );
  await page.keyboard.press("Escape");
  await page.locator(".fc-side:not([data-open])").waitFor();
  r.ok("Esc closes the settings", true);
  await page.locator("body").click({ position: { x: 5, y: 400 } });

  // 2 + 3. the first round, with a reload after 3 answers.
  const r1 = roundOf(page);
  const n1 = (await items(r1)).length;
  await playRound(page, "round 1", { reloadAt: 3 });
  await checkFinish(page, "round 1", n1);

  // 6. each mode, from a finish screen.
  for (const [name, mode] of [
    ["New cards", "new"],
    ["Mix", "mix"],
    ["Rehearse", "rehearse"],
  ] as const) {
    const prev = roundOf(page);
    const prevMissed = (await answers(prev)).find(
      (a) => a.answer === "wrong",
    )!.card_id;
    const id = await continueWith(page, name);
    const [row] = await db.query<{ mode: string; started_at: Date }>(
      "select mode, started_at from flashcards_rounds where id = $1",
      [id],
    );
    const queue = await items(id);
    r.eq(`${name}: the round's mode`, row?.mode, mode);
    r.ok(`${name}: last round's miss is in it`, queue.includes(prevMissed));
    if (mode === "new") {
      const seen = await seenBefore(
        queue.filter((id) => id !== prevMissed),
        row!.started_at.toISOString(),
      );
      r.eq(`${name}: the rest were never seen`, [...seen], []);
    }
    if (mode === "rehearse") {
      r.note(`Rehearse asks ${queue.length} card(s): ${queue.join(", ")}`);
    }
    if (queue.length < 2) {
      // Nothing more to ask: the miss alone. Answer it right and stop.
      await page.keyboard.press("Space");
      await page.keyboard.press("3");
      await page.locator(DONE).waitFor();
      r.ok(`${name}: a round of the miss alone finishes`, true);
      continue;
    }
    await playRound(page, name);
    await checkFinish(page, name, queue.length);
  }

  r.ok(
    "no page errors",
    captured.pageErrors.length === 0,
    captured.pageErrors.join("\n"),
  );
});

await r.finish();
