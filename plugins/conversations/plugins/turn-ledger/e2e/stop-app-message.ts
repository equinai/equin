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
      const decision = `dec-${crypto.randomUUID()}`;
      await db.query(
        `INSERT INTO decisions (id, task_id, opened_by_conversation_id, label, state, question, body, options)
         VALUES ($1, $2, $3, $4, 'decision', $5, '', $6::jsonb)`,
        [
          decision,
          conv.taskId,
          conv.id,
          `D${i}`,
          `Which code word, try ${i}?`,
          JSON.stringify([
            { key: "A", text: "The one in my note.", recommended: true },
            { key: "B", text: "None.", recommended: false },
          ]),
        ],
      );
      won = await stopped(() =>
        post("/api/decisions/answers", {
          submissionId: crypto.randomUUID(),
          answers: [{ decision, pick: "A", note: `The word is ${word}.` }],
        }),
      );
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
    await page.close();
    await r.finish();
  });
} finally {
  await cleanup();
}
