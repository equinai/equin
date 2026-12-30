import { describe, expect, test } from "bun:test";
import { adaptedQuota } from "../../core/internal/meters";
import { adaptedSpend, live, month } from "../../core";
import { defineBillingAdapter } from "./adapters";
import { declareExternalService } from "./service";

const service = declareExternalService({
  id: "ledger-test",
  provider: "test",
  account: "a",
  transport: "subprocess",
  consoleUrl: "https://example.com/billing",
  limits: {
    meters: {
      calls: adaptedQuota({
        label: "Calls",
        unit: "calls",
        period: month("UTC"),
        ledger: "a test ledger",
      }),
    },
  },
  cost: {
    meters: {
      spend: adaptedSpend({
        label: "Spend",
        period: month("UTC"),
        ledger: "a test ledger",
        billed: true,
      }),
      plan: live({
        kind: "plan",
        label: "Plan",
        everyMinutes: 60,
        cadence: "test",
      }),
    },
  },
});

const reads = { tables: [], reason: "test" };

describe("defineBillingAdapter", () => {
  test("reads every adapter meter, by its key", async () => {
    const adapter = defineBillingAdapter(service, {
      reads,
      read: async () => ({
        calls: {
          kind: "quota",
          periodKey: "2026-12",
          used: 1,
          limit: 10,
          at: null,
        },
        spend: {
          kind: "spend",
          periodKey: "2026-12",
          amount: { micros: 5, currency: "USD" },
          at: null,
        },
      }),
    });
    expect([...adapter.meters].sort()).toEqual(["calls", "spend"]);
    expect(Object.keys(await adapter.read())).toEqual(["calls", "spend"]);
  });

  test("a state of the wrong kind is a loud error, never a reading", async () => {
    const adapter = defineBillingAdapter(service, {
      reads,
      read: async () => ({
        calls: {
          kind: "spend",
          periodKey: "2026-12",
          amount: { micros: 5, currency: "USD" },
          at: null,
        },
        spend: {
          kind: "spend",
          periodKey: "2026-12",
          amount: { micros: 5, currency: "USD" },
          at: null,
        },
      }),
    });
    await expect(adapter.read()).rejects.toThrow(
      /is a quota meter; its adapter read a spend/,
    );
  });

  test("a service with no client takes no client-counted meter", () => {
    expect(() =>
      declareExternalService({
        id: "bad",
        provider: "p",
        account: "a",
        transport: "none",
        consoleUrl: "https://example.com",
        cost: { free: "test" },
        limits: {
          meters: {
            q: {
              kind: "quota",
              source: "counted",
              // @ts-expect-error — a client-counted quota on a service with no client
              by: "client",
              label: "Q",
              unit: "u",
              limit: 1,
              period: month("UTC"),
              onLimit: "block",
            },
          },
        },
      }),
    ).toThrow(/has none/);
  });
});
