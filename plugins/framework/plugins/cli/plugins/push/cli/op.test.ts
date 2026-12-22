// A push that ends before it asks for the push mutex is on record all the same
// (./op.ts). Each case is a process of its own: the record is closed as it exits.
import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { readOpStates } from "@plugins/debug/plugins/profiling/plugins/op-log/cli";
import { spawnCaptured } from "@plugins/infra/plugins/spawn/core";

/** Open a push's op in a child, run `body` with it, and read what it recorded. */
async function pushThat(body: string, typedAt?: number) {
  const pushId = randomUUID();
  const child = await spawnCaptured(
    [
      process.execPath,
      "-e",
      `import { openPushOp } from ${JSON.stringify(join(import.meta.dir, "op.ts"))};
       const { profiler, refuse } = openPushOp({
         pushId: ${JSON.stringify(pushId)}, branch: "b", opSlug: "att-1-x",
         mode: "worktree", typedAt: ${String(typedAt)},
       });
       ${body}`,
    ],
    { timeoutMs: 60_000 },
  );
  const state = readOpStates().get(pushId);
  return { child, state };
}

test("refused: a failed row, with no wait for the mutex", async () => {
  const { child, state } = await pushThat(
    `await profiler.step("commit", async () => refuse("Missing -m"));`,
  );
  expect(child.exitCode).toBe(1);
  expect(child.stderr).toContain("Missing -m");
  expect(state).toMatchObject({ outcome: "failed", waits: [], openSteps: [] });
  expect(state!.steps.map((s) => s.name)).toEqual(["commit"]);
});

test("broken: an error row, the step it broke in closed", async () => {
  const { child, state } = await pushThat(
    `await profiler.step("normalize-inherited", async () => { throw new Error("no"); });`,
  );
  expect(child.exitCode).not.toBe(0);
  expect(state).toMatchObject({ outcome: "error", waits: [], openSteps: [] });
  expect(state!.steps.map((s) => s.name)).toEqual(["normalize-inherited"]);
});

test("the op starts when the push was typed, its boot recorded", async () => {
  const typedAt = Date.now() - 30_000;
  const { state } = await pushThat("", typedAt);
  expect(state!.steps.map((s) => s.name)).toEqual(["boot"]);
  expect(state!.steps[0]!.durationMs).toBeGreaterThanOrEqual(29_000);
  expect(state!.requestedAt).toBe(new Date(typedAt).toISOString());
});
