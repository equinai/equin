// One real launch against this checkout's build, timed to its first tool
// call: launch a conversation whose prompt asks for one Bash call, wait until
// its transcript holds that call's result, then print the launch record's
// marks (request → spawn, checkout child, prepare end, agent start, CLI
// ready, first token), the launch turn's submission, and the first tool
// call's issue and result — all as offsets from the request. Closes the
// conversation it launched.
//
// Pins the 2026-12-20 change (research/2026-12-20-conversations-prompt-at-files-written.md):
// the prompt goes once the checkout's files are written and its install gated,
// so `turn-submitted` precedes `prepare-ended` on a cold launch.
//
// Usage: ./equin run plugins/conversations/plugins/launch-timeline/e2e/first-tool-call.ts
import { readFile } from "node:fs/promises";
import {
  boot,
  openDeployDb,
  pageFetch,
  pathUrl,
  report,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";

export const e2e = {
  kind: "test",
  target: "build",
  writes: true,
  run: {
    manual: ["external-effects", "timing"],
    why: "Launches a real agent (a Claude Code session and a worktree checkout) and times it.",
  },
} satisfies E2eScript;

const BUDGET_MS = 10 * 60_000;
const PROMPT =
  "Run exactly one Bash command, `ls`, then reply with the single word done. Do nothing else.";

const r = report("launch-timeline: request → first token → first tool call");

interface ToolTimes {
  issued: number | null;
  result: number | null;
}

/** The first tool_use and its tool_result in the transcript, as epoch ms. */
async function firstToolCall(paths: string[]): Promise<ToolTimes> {
  const times: ToolTimes = { issued: null, result: null };
  for (const p of paths) {
    let text: string;
    try {
      text = await readFile(p, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw err;
    }
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      const ev = JSON.parse(line) as {
        type?: string;
        timestamp?: string;
        message?: { content?: unknown };
      };
      const content = Array.isArray(ev.message?.content)
        ? (ev.message.content as { type?: string }[])
        : [];
      const at = ev.timestamp ? Date.parse(ev.timestamp) : null;
      if (times.issued === null && content.some((c) => c.type === "tool_use"))
        times.issued = at;
      if (
        times.result === null &&
        content.some((c) => c.type === "tool_result")
      )
        times.result = at;
    }
  }
  return times;
}

await withBrowser(async (h) => {
  const { page } = await h.session();
  await boot(page, pathUrl("/agents"));
  const res = await pageFetch(page, "/api/conversations", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      launchedFrom: "conversations.launch-timeline",
      model: "haiku",
      prompt: PROMPT,
    }),
  });
  const created = (await res.json()) as { id?: string };
  if (!res.ok || typeof created.id !== "string") {
    r.fail("launched a conversation", JSON.stringify(created));
    await r.finish();
    return;
  }
  const id = created.id;
  console.log(`launched ${id}`);
  const t0 = Date.now();
  let tool: ToolTimes = { issued: null, result: null };
  while (Date.now() - t0 < BUDGET_MS) {
    const t = await pageFetch(page, `/api/conversations/${id}/transcript`);
    if (t.ok) {
      const { paths } = (await t.json()) as { paths: string[] };
      tool = await firstToolCall(paths);
      if (tool.result !== null) break;
    }
    await page.waitForTimeout(500);
  }

  const db = openDeployDb();
  const [row] = await db.query<{
    created_at: Date;
    marks: Record<string, { wallMs: number } | undefined> | null;
    checkout_source: string | null;
    checkout_steps: unknown;
    submitted_at: Date | null;
  }>(
    `SELECT c.created_at, l.marks, l.checkout_steps, l.checkout_source,
            (SELECT min(t.submitted_at) FROM conversation_turns t WHERE t.conversation_id = c.id) AS submitted_at
       FROM conversations c LEFT JOIN conversations_ext_launch l ON l.parent_id = c.id
      WHERE c.id = $1`,
    [id],
  );
  await db.close();
  const req = row!.created_at.getTime();
  const at = (ms: number | null | undefined): string =>
    ms === null || ms === undefined
      ? "—"
      : `+${((ms - req) / 1000).toFixed(1)} s`;
  console.log(`checkout source         ${row!.checkout_source ?? "—"}`);
  for (const [phase, stamp] of Object.entries(row!.marks ?? {}).sort(
    (a, b) => (a[1]?.wallMs ?? 0) - (b[1]?.wallMs ?? 0),
  ))
    console.log(`${phase.padEnd(24)}${at(stamp?.wallMs)}`);
  console.log(`checkout steps (raw): ${JSON.stringify(row!.checkout_steps)}`);
  console.log(`turn submitted          ${at(row!.submitted_at?.getTime())}`);
  console.log(`first tool call issued  ${at(tool.issued)}`);
  console.log(`first tool call result  ${at(tool.result)}`);

  r.ok(
    "the first tool call completed",
    tool.result !== null,
    JSON.stringify(tool),
  );
  const close = await pageFetch(page, `/api/conversations/${id}/close`, {
    method: "POST",
  });
  r.ok("closed the launched conversation", close.ok, await close.text());
  await r.finish();
});
