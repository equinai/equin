// A slow launch files its report, a launch inside its budget files none — on
// this checkout's build, with two real launches (a Haiku conversation each):
//
// 1. `firstTokenMs` set to 1 ms, so any launch is slow: once the launch's
//    first token and its checkout's end landed (the record is complete), the
//    `launch first-token (<source> checkout)` slow-op row counts it once, its
//    sample naming the conversation, and its slow-op report carries the
//    split (queue, checkout child, steps, CLI, prompt, model).
// 2. `firstTokenMs` set to 10 min: the second launch's first token adds
//    nothing to that row.
//
// WRITES: the slow-launch budget (agent-marked; withBrowser reverts it), two
// conversations (closed at the end) and their checkouts.
//
// Usage: ./equin run plugins/conversations/plugins/launch-timeline/plugins/slow-launch/e2e/slow-launch-report.ts
import {
  agentFetch,
  openDeployDb,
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
    why: "Launches two real agents (a Claude Code session and a checkout each).",
  },
} satisfies E2eScript;

const STORE = "conversations/launch-timeline/slow-launch/slow-launch.jsonc";
const WAIT_MS = 10 * 60_000;
const r = report(
  "slow-launch: a slow launch files its report, a fast one none",
);

async function setBudget(ms: number): Promise<void> {
  const res = await agentFetch("/api/config-v2/set-field", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ storePath: STORE, key: "firstTokenMs", value: ms }),
  });
  if (!res.ok)
    throw new Error(
      `set-field firstTokenMs -> ${res.status}: ${await res.text()}`,
    );
}

const db = openDeployDb();

async function launch(): Promise<string> {
  const res = await agentFetch("/api/conversations", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      launchedFrom: "conversations.launch-timeline.slow-launch",
      model: "haiku",
      prompt: "Reply with the single word done. Do nothing else.",
    }),
  });
  const created = (await res.json()) as { id?: string };
  if (!res.ok || typeof created.id !== "string")
    throw new Error(`launch -> ${res.status}: ${JSON.stringify(created)}`);
  return created.id;
}

/**
 * Wait until the launch's record is complete — its first token and its
 * checkout's end recorded — and answer its checkout source.
 */
async function firstToken(id: string): Promise<string | null> {
  const t0 = Date.now();
  while (Date.now() - t0 < WAIT_MS) {
    const [row] = await db.query<{ done: boolean; source: string | null }>(
      `SELECT marks ?& array['first-token', 'prompt-typed', 'prepare-ended'] AS done,
              checkout_source AS source
         FROM conversations_ext_launch WHERE parent_id = $1`,
      [id],
    );
    if (row?.done) return row.source;
    await new Promise((res) => setTimeout(res, 1000));
  }
  throw new Error(`${id}: no first token after ${WAIT_MS} ms`);
}

type OpRow = {
  operation: string;
  count: number;
  recent_samples: { variant?: string }[];
};

async function firstTokenOps(): Promise<OpRow[]> {
  return db.query<OpRow>(
    `SELECT operation, count, recent_samples FROM slow_ops
      WHERE operation_kind = 'launch' AND operation LIKE 'first-token%'`,
  );
}

/** Wait until the judge job's run settled: its row moved, or 15 s passed. */
async function settle(before: number): Promise<OpRow[]> {
  const t0 = Date.now();
  for (;;) {
    const rows = await firstTokenOps();
    const total = rows.reduce((n, x) => n + x.count, 0);
    if (total !== before || Date.now() - t0 > 15_000) return rows;
    await new Promise((res) => setTimeout(res, 500));
  }
}

const count = (rows: OpRow[]) => rows.reduce((n, x) => n + x.count, 0);
const closeAll: string[] = [];

await withBrowser(async () => {
  await setBudget(1);
  const before = count(await firstTokenOps());
  const slow = await launch();
  closeAll.push(slow);
  const source = await firstToken(slow);
  const rows = await settle(before);
  const op = `first-token (${source === null ? "no checkout" : `${source} checkout`})`;
  r.ok("the launch had a checkout (its source named)", source !== null, op);
  const row = rows.find((x) => x.operation === op);
  r.ok(
    `a slow launch counts on \`launch ${op}\``,
    count(rows) === before + 1,
    JSON.stringify(rows.map((x) => [x.operation, x.count])),
  );
  r.ok(
    "its sample names the conversation",
    row?.recent_samples.some((s) => s.variant === slow) === true,
    JSON.stringify(row?.recent_samples.at(-1)),
  );
  const [rep] = await db.query<{
    id: string;
    data: { waits?: Record<string, number> };
  }>(
    `SELECT id, data FROM reports WHERE kind = 'slow-op' AND fingerprint = $1`,
    [`slow-op:launch:${op}`],
  );
  console.log(`report ${rep?.id}: waits ${JSON.stringify(rep?.data.waits)}`);
  r.ok(
    "a slow-op report carries the split",
    rep !== undefined &&
      ["model first token", "prompt typed"].every((k) =>
        Object.keys(rep.data.waits ?? {}).includes(k),
      ) &&
      Object.keys(rep.data.waits ?? {}).some((k) => k.startsWith("step ")),
    JSON.stringify(rep?.data),
  );

  await setBudget(600_000);
  const fast = await launch();
  closeAll.push(fast);
  await firstToken(fast);
  const after = await settle(count(rows));
  r.ok(
    "a launch inside its budget files nothing",
    count(after) === count(rows),
    JSON.stringify(after.map((x) => [x.operation, x.count])),
  );

  for (const id of closeAll) {
    const c = await agentFetch(`/api/conversations/${id}/close`, {
      method: "POST",
    });
    r.ok(`closed ${id}`, c.ok, await c.text());
  }
});
await db.close();
await r.finish();
