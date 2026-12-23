/**
 * Stop on an app message, against a real Claude session: the message is not
 * the user's draft, so Stop interrupts it and leaves it in the conversation.
 *
 *   1. An event turn (the answer to a decision, submitted as the inbox does)
 *      starts a turn; the user clicks Stop before the agent replies. Its row
 *      stays `accepted` and the composer stays empty.
 *   2. The next message the user sends is answered from that event: the agent
 *      still has it.
 *   3. The user's own message, stopped the same way, is back in the composer.
 *
 *   4. An event sent while the user's message runs, then Stop: whether the message
 *      goes back to the composer or stays (it had a reply), the agent gets the
 *      event by itself, exactly once.
 *
 * Haiku may reply before the click lands (Stop then keeps any turn): each part
 * is tried again until the Stop wins, and fails when it never does.
 *
 *   ./equin run plugins/conversations/plugins/turn-ledger/e2e/stop-app-message.ts [--out <prefix>]
 */
import {
  agentFetch,
  arg,
  boot,
  onBeforeFinish,
  openDeployDb,
  pathUrl,
  report,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import { waitFor } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/plugins/page-ready/core";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";

export const e2e = {
  kind: "test",
  target: "build",
  writes: true,
  run: {
    manual: ["external-effects", "heavy"],
    why: "starts a real Claude Code agent (a few short Haiku turns) and stops it",
  },
} satisfies E2eScript;

const TRIES = 6;
const out = arg("out");
const db = openDeployDb();
let conversationId: string | null = null;
let taskId: string | null = null;

let cleaned = false;
async function cleanup(): Promise<void> {
  if (cleaned) return;
  cleaned = true;
  if (conversationId !== null)
    await agentFetch(`/api/conversations/${conversationId}/close`, {
      method: "POST",
    });
  if (taskId !== null)
    await db.query("DELETE FROM tasks WHERE id = $1", [taskId]);
  await db.close();
}
onBeforeFinish(cleanup);

async function post(path: string, body: unknown): Promise<unknown> {
  const res = await agentFetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return res.json();
}

async function newestTurn(
  conv: string,
): Promise<{ kind: string; state: string } | undefined> {
  const rows = await db.query<{ kind: string; state: string }>(
    `SELECT kind, state FROM conversation_turns
      WHERE conversation_id = $1 ORDER BY created_at DESC LIMIT 1`,
    [conv],
  );
  return rows[0];
}

async function awaitIdle(conv: string): Promise<void> {
  const idle = await waitFor(
    async () =>
      (
        await db.query<{ status: string }>(
          "SELECT status FROM conversations WHERE id = $1",
          [conv],
        )
      )[0]?.status,
    (s) => s === "waiting",
    { timeoutMs: 180_000 },
  );
  if (!idle.ok) throw new Error(`the agent never went idle (${idle.value})`);
}

/** Open a decision; what it answers submits the user's pick, an event to the agent. */
async function openDecision(
  conv: { id: string; taskId: string },
  label: string,
  word: string,
): Promise<() => Promise<unknown>> {
  const decision = `dec-${crypto.randomUUID()}`;
  await db.query(
    `INSERT INTO decisions (id, task_id, opened_by_conversation_id, label, state, question, body, options)
     VALUES ($1, $2, $3, $4, 'decision', $5, '', $6::jsonb)`,
    [
      decision,
      conv.taskId,
      conv.id,
      label,
      `Which code word, ${label}?`,
      JSON.stringify([
        { key: "A", text: "The one in my note.", recommended: true },
        { key: "B", text: "None.", recommended: false },
      ]),
    ],
  );
  return () =>
    post("/api/decisions/answers", {
      submissionId: crypto.randomUUID(),
      answers: [{ decision, pick: "A", note: `The word is ${word}.` }],
    });
}

/** How many user-side transcript lines (a message, or one folded in) hold `word`. */
async function linesHolding(conv: string, word: string): Promise<number> {
  const res = await agentFetch(`/api/conversations/${conv}/transcript`);
  const { paths } = (await res.json()) as { paths: string[] };
  const files = await Promise.all(paths.map((path) => Bun.file(path).text()));
  return files
    .join("\n")
    .split("\n")
    .filter((raw) => raw.includes(word))
    .map((raw) => JSON.parse(raw) as { type?: string })
    .filter((line) => line.type === "user" || line.type === "attachment")
    .length;
}

/** How many assistant messages the conversation's transcript holds. */
async function replies(conv: string): Promise<number> {
  const res = await agentFetch(`/api/conversations/${conv}/transcript`);
  const { paths } = (await res.json()) as { paths: string[] };
  const files = await Promise.all(paths.map((path) => Bun.file(path).text()));
  return files
    .join("\n")
    .split("\n")
    .filter((line) => line.includes('"type":"assistant"')).length;
}

try {
  const conv = (await post("/api/conversations", {
    prompt: "Reply with the single word READY, then stop.",
    model: "haiku",
    workspace: { kind: "scratch", profile: "scratch.hello", input: {} },
    launchedFrom: "conversations.turn-ledger",
  })) as { id: string; taskId: string };
  conversationId = conv.id;
  taskId = conv.taskId;
  await awaitIdle(conv.id);

  await withBrowser(async (h) => {
    const r = report("Stop on an app message, and on the user's own");
    const { page } = await h.session({
      viewport: { width: 1200, height: 900 },
    });
    await boot(page, pathUrl(`/agents/c/${conv.id}`), {
      marker: "[data-event-key]",
      settleMs: 1500,
    });
    const composer = page.locator('[contenteditable="true"]').last();
    const stop = page.getByRole("button", { name: "Stop", exact: true });
    const composerText = async (): Promise<string> =>
      (await composer.innerText()).trim();

    // Start a turn and click Stop as it starts. Whether no reply beat the click.
    async function stopped(start: () => Promise<unknown>): Promise<boolean> {
      const before = await replies(conv.id);
      await start();
      await stop.click({ timeout: 60_000 });
      await awaitIdle(conv.id);
      await page.waitForTimeout(1500);
      return (await replies(conv.id)) === before;
    }

    // 1. The app's message.
    let word = "";
    let won = false;
    for (let i = 1; i <= TRIES && !won; i++) {
      word = `MARMOT${i}`;
      const answer = await openDecision(conv, `D${i}`, word);
      won = await stopped(answer);
      if (!won) r.note(`event, try ${i}: the reply beat the Stop`);
    }
    r.ok("Stop landed before the agent replied to the event", won);
    const event = await newestTurn(conv.id);
    r.eq("the event's row stays accepted", event, {
      kind: "event",
      state: "accepted",
    });
    r.eq("the composer is empty", await composerText(), "");
    if (out) await page.screenshot({ path: `${out}-event-stopped.png` });

    // 2. The agent still has it.
    await composer.click();
    await page.keyboard.type(
      "Reply with only the code word the last event gave you.",
    );
    await page.keyboard.press("Enter");
    const said = await waitFor(
      () => page.getByText(word, { exact: true }).count(),
      (n) => n > 0,
      { timeoutMs: 90_000 },
    );
    r.ok(`the agent answers ${word} from the stopped event`, said.ok);
    if (out) await page.screenshot({ path: `${out}-event-read.png` });
    await awaitIdle(conv.id);

    // 3. The user's own message.
    const mine = "Count from 1 to 500, one number per line.";
    won = false;
    for (let i = 1; i <= TRIES && !won; i++) {
      won = await stopped(async () => {
        await composer.click();
        await page.keyboard.type(mine);
        await page.keyboard.press("Enter");
      });
      if (!won) r.note(`own message, try ${i}: the reply beat the Stop`);
    }
    r.ok("Stop landed before the agent replied to the user", won);
    r.eq(
      "the user's own message is back in the composer",
      await composerText(),
      mine,
    );
    r.eq("its row is returned", await newestTurn(conv.id), {
      kind: "turn",
      state: "returned",
    });
    if (out) await page.screenshot({ path: `${out}-own-stopped.png` });

    // 4. An event queued behind the user's message when it is stopped.
    won = false;
    for (let i = 1; i <= TRIES && !won; i++) {
      const queued = `BADGER${i}`;
      const answer = await openDecision(conv, `Q${i}`, queued);
      await composer.click();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.press("Backspace");
      await page.keyboard.type(mine);
      await page.keyboard.press("Enter");
      await stop.waitFor({ timeout: 60_000 });
      await answer();
      const before = await newestTurn(conv.id);
      await stop.click({ timeout: 60_000 });
      const taken = await waitFor(
        () => newestTurn(conv.id),
        (turn) => turn?.kind === "event" && turn.state === "accepted",
        { timeoutMs: 90_000 },
      );
      await awaitIdle(conv.id);
      won = before?.state === "typed" && (await composerText()) === mine;
      const how = won ? "taken back" : "kept";
      r.note(`try ${i}: event ${before?.state} at Stop, message ${how}`);
      r.ok(`try ${i}: the agent took the event`, taken.ok);
      r.eq(
        `try ${i}: the agent has it exactly once`,
        await linesHolding(conv.id, queued),
        1,
      );
    }
    r.ok("Stop took the message back with the event queued behind it", won);
    if (out) await page.screenshot({ path: `${out}-queued-event.png` });
    await page.close();
    await r.finish();
  });
} finally {
  await cleanup();
}
