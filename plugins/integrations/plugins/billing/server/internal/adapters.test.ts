import { describe, expect, test } from "bun:test";
import { adaptedQuota } from "../../core/internal/meters";
import { adaptedSpend, manual, month, type MeterRow } from "../../core";
import { defineBillingAdapter } from "./adapters";
import { declareExternalService } from "./service";
import { unconfirmedReport } from "./unconfirmed";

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
      plan: manual({ kind: "plan", label: "Plan", why: "No API." }),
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

describe("unconfirmedReport", () => {
  const decl = manual({ kind: "plan", label: "AI Pro", why: "No API." });
  const plan = {
    kind: "plan" as const,
    price: { micros: 21_990_000, currency: "EUR" as const },
    per: "month" as const,
    renewsAt: "2026-12-11T00:00:00.000Z",
    extra: null,
  };
  const row = (enteredAt: string): MeterRow =>
    ({
      id: "google-ai-pro.plan",
      label: "AI Pro",
      service: "google-ai-pro",
      provider: "google",
      account: "google-one",
      kind: "plan",
      source: "manual",
      consoleUrl: "https://one.google.com/settings",
      meter: decl,
      counted: null,
      manual: { value: plan, enteredAt },
      adapted: null,
    }) as MeterRow;
  const at = new Date("2026-12-11T00:00:01Z");

  test("files once the scheduled entry lapsed", () => {
    const r = unconfirmedReport(
      row("2026-11-11T00:00:00.000Z"),
      "2026-11-11T00:00:00.000Z",
      at,
    );
    expect(r?.kind).toBe("billing-unconfirmed");
    expect(r?.message).toContain("AI Pro needs confirming");
  });

  test("a newer value supersedes the scheduled one", () => {
    expect(
      unconfirmedReport(
        row("2026-12-10T00:00:00.000Z"),
        "2026-11-11T00:00:00.000Z",
        at,
      ),
    ).toBeNull();
  });

  test("a deleted item files nothing", () => {
    expect(
      unconfirmedReport(undefined, "2026-11-11T00:00:00.000Z", at),
    ).toBeNull();
  });
});
