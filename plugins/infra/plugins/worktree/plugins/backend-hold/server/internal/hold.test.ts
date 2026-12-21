import { afterEach, describe, expect, test } from "bun:test";
import { asNamespace } from "@plugins/infra/plugins/namespace/core";
import {
  BackendHoldError,
  holdBackendDown,
  restartBackend,
  startBackend,
} from "./hold";

const realFetch = globalThis.fetch;
const calls: string[] = [];

function gatewayAnswers(answer: () => Response | Promise<Response>): void {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    calls.push(String(input));
    return answer();
  }) as typeof fetch;
}

afterEach(() => {
  globalThis.fetch = realFetch;
  calls.length = 0;
});

const ns = asNamespace("sonata.att-1-x");

describe("holdBackendDown", () => {
  test("asks the gateway for a held stop of exactly this namespace", async () => {
    gatewayAnswers(() => Response.json({ held: true }));
    const held = await holdBackendDown(ns, 8700, { reason: "Testing" });
    expect(held.namespace).toBe(ns);
    expect(calls).toEqual([
      "http://localhost:8700/gateway/worktrees/sonata.att-1-x/stop?hold=1&reason=Testing",
    ]);
  });

  test("a reason travels with the hold", async () => {
    gatewayAnswers(() => Response.json({ held: true }));
    await holdBackendDown(ns, 8700, { reason: "Migrating PostgreSQL 18 → 19" });
    expect(calls).toEqual([
      "http://localhost:8700/gateway/worktrees/sonata.att-1-x/stop?hold=1&reason=Migrating+PostgreSQL+18+%E2%86%92+19",
    ]);
  });

  test("an empty reason is refused before the gateway is asked", async () => {
    gatewayAnswers(() => Response.json({ held: true }));
    await expect(holdBackendDown(ns, 8700, { reason: "  " })).rejects.toThrow(
      /needs a reason/,
    );
    expect(calls).toEqual([]);
  });

  test("a stop the gateway did not hold is refused", async () => {
    gatewayAnswers(() => Response.json({ held: false }));
    await expect(
      holdBackendDown(ns, 8700, { reason: "Testing" }),
    ).rejects.toThrow(BackendHoldError);
  });

  test("a gateway that predates the hold (no field) is refused", async () => {
    gatewayAnswers(() => Response.json({ name: ns }));
    await expect(
      holdBackendDown(ns, 8700, { reason: "Testing" }),
    ).rejects.toThrow(/did not hold it down/);
  });

  test("a failed stop is refused", async () => {
    gatewayAnswers(() => new Response("worktree is stopping", { status: 503 }));
    await expect(
      holdBackendDown(ns, 8700, { reason: "Testing" }),
    ).rejects.toThrow(/gateway 503/);
  });

  test("an unregistered namespace has nothing to hold", async () => {
    gatewayAnswers(() => new Response("not found", { status: 404 }));
    expect(
      (await holdBackendDown(ns, 8700, { reason: "Testing" })).namespace,
    ).toBe(ns);
  });

  test("an unreachable gateway runs no backend", async () => {
    gatewayAnswers(() => {
      throw new TypeError("fetch failed");
    });
    expect(
      (await holdBackendDown(ns, 8700, { reason: "Testing" })).namespace,
    ).toBe(ns);
  });
});

describe("startBackend", () => {
  test("deploy-starts the held namespace", async () => {
    gatewayAnswers(() => Response.json({ held: true }));
    const held = await holdBackendDown(ns, 8700, { reason: "Testing" });
    gatewayAnswers(() => Response.json({ state: "running" }));
    await startBackend(held);
    expect(calls.at(-1)).toBe(
      "http://localhost:8700/gateway/worktrees/sonata.att-1-x/restart",
    );
  });

  test("a boot failure is thrown", async () => {
    gatewayAnswers(() => new Response("{}", { status: 404 }));
    const held = await holdBackendDown(ns, 8700, { reason: "Testing" });
    gatewayAnswers(() => new Response("boot crashed", { status: 502 }));
    await expect(startBackend(held)).rejects.toThrow(/failed to boot/);
  });
});

describe("restartBackend", () => {
  test("deploy-starts the namespace without a hold, and says it restarted", async () => {
    gatewayAnswers(() => Response.json({ restarted: true }));
    expect(await restartBackend(ns, 8700)).toEqual({ kind: "restarted" });
    expect(calls).toEqual([
      "http://localhost:8700/gateway/worktrees/sonata.att-1-x/restart",
    ]);
  });

  test("an unregistered namespace starts nothing", async () => {
    gatewayAnswers(() => new Response("not found", { status: 404 }));
    expect(await restartBackend(ns, 8700)).toEqual({ kind: "not-registered" });
  });

  test("an unreachable gateway starts nothing", async () => {
    gatewayAnswers(() => {
      throw new TypeError("fetch failed");
    });
    expect(await restartBackend(ns, 8700)).toEqual({ kind: "gateway-down" });
  });

  test("no answer within the bound is its own outcome, not a throw", async () => {
    gatewayAnswers(() => {
      throw new DOMException("The operation timed out.", "TimeoutError");
    });
    expect((await restartBackend(ns, 8700)).kind).toBe("timed-out");
  });

  test("a boot failure is thrown with the gateway's reason", async () => {
    gatewayAnswers(() => new Response("migration failed", { status: 500 }));
    await expect(restartBackend(ns, 8700)).rejects.toThrow(/migration failed/);
  });
});
