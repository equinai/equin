/**
 * A job's `when` decides at delivery whether an event reaches it at all: an
 * event it declines resolves to no delivery, so no queue row and no run.
 */
import { describe, expect, test } from "bun:test";
import { z } from "zod";
import {
  defineJob,
  type JobCtx,
  UNSAFE_getRegisteredJob,
} from "@plugins/infra/plugins/jobs/server";
import { resolveDelivery } from "./deliver";

const doneOnly = defineJob({
  name: "events-test.deliver-when-done",
  description: "Test job that reacts to done statuses only.",
  hold: "instant",
  input: z.object({}),
  dedup: "none",
  event: z.object({ status: z.string() }).passthrough(),
  when: (event) => event.status === "done",
  run: ({ event }) => {
    if (event !== undefined) ran.push(event.status);
  },
});
await doneOnly.register();
const ran: string[] = [];

const throwing = defineJob({
  name: "events-test.deliver-when-throws",
  description: "Test job whose event filter throws.",
  hold: "instant",
  input: z.object({}),
  dedup: "none",
  event: z.object({ status: z.string() }).passthrough(),
  when: () => {
    throw new Error("broken filter");
  },
  run: () => {},
});
await throwing.register();

const delivery = (status: string, jobName: string = doneOnly.name) => ({
  eventName: "events-test.status",
  triggerId: "00000000-0000-4000-8000-000000000001",
  jobName,
  jobWith: {},
  eventPayload: { status },
  oneShot: false,
});

describe("resolveDelivery with a job's when", () => {
  test("an event the job accepts is delivered, with its event", () => {
    const resolved = resolveDelivery(delivery("done"));
    expect(resolved.kind === "deliver" && resolved.event).toEqual({
      status: "done",
    });
  });

  test("an event the job declines is not delivered", () => {
    expect(resolveDelivery(delivery("working"))).toEqual({
      kind: "skip",
    });
  });

  test("a when that throws is skipped, never thrown into the emitter", () => {
    expect(resolveDelivery(delivery("done", throwing.name))).toEqual({
      kind: "skip",
    });
  });

  test("a row queued before its job had a when still runs only what when takes", async () => {
    const job = UNSAFE_getRegisteredJob(doneOnly.name);
    const ctx = {} as JobCtx;
    await job?.run({ input: {}, event: { status: "working" }, ctx });
    await job?.run({ input: {}, event: { status: "done" }, ctx });
    expect(ran).toEqual(["done"]);
  });
});

// The 2026-12-20 incident: an `exec` child (a partial start) emitted an event
// whose subscriber job lived outside its closure, and delivery deleted the
// binding as stale. A process that does not own the schema — this suite boots
// no graph, so `ownsSchema()` is false — must hand the target on, never
// judge it gone (no row is touched: no database is reached at all).
describe("resolveDelivery with a target this process did not load", () => {
  test("defers it to the outbox instead of deleting the binding", () => {
    const d = delivery("done", "events-test.not-loaded-here");
    expect(resolveDelivery(d)).toEqual({ kind: "defer", delivery: d });
  });
});
