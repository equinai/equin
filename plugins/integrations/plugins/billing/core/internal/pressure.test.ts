import { describe, expect, test } from "bun:test";
import { money } from "./money";
import { month } from "./period";
import {
  BalanceReadingSchema,
  live,
  quota,
  SpendReadingSchema,
  type BalanceReading,
  type QuotaReading,
} from "./meters";
import {
  meterLevel,
  pressure,
  quotaCrossings,
  quotaWarnLine,
} from "./pressure";

const q = (
  used: number,
  limit: number,
  forecastAtReset: number | null = null,
): QuotaReading => ({
  kind: "quota",
  used,
  limit,
  unit: "emails",
  resetsAt: null,
  forecastAtReset,
});

/** A declaration with no floor: the reading alone decides. */
const plain = live({
  kind: "quota",
  label: "q",
  everyMinutes: 60,
  cadence: "test",
});

describe("pressure / meterLevel", () => {
  test("a quota warns from 80% and is at its limit at 100%", () => {
    expect(meterLevel(plain, q(79, 100))).toBe("ok");
    expect(meterLevel(plain, q(80, 100))).toBe("warn");
    expect(meterLevel(plain, q(99, 100))).toBe("warn");
    expect(meterLevel(plain, q(100, 100))).toBe("limit");
    expect(meterLevel(plain, q(130, 100))).toBe("limit");
  });

  test("a forecast past the limit does not warn: only what is used does", () => {
    expect(meterLevel(plain, q(10, 100, 150))).toBe("ok");
    expect(meterLevel(plain, q(80, 100, 90))).toBe("warn");
  });

  test("a balance's pressure is its spent share", () => {
    const b = {
      kind: "balance" as const,
      left: money(1, "EUR"),
      total: money(10, "EUR"),
      expiresAt: null,
    };
    expect(pressure(b)).toBeCloseTo(0.9);
    expect(meterLevel(plain, b)).toBe("warn");
  });

  test("a budget lowered to 0 is spent whole once anything was spent", () => {
    const zero = (spent: number) =>
      pressure({
        kind: "spend",
        amount: money(spent, "EUR"),
        budget: money(0, "EUR"),
      });
    expect(zero(2)).toBe(1);
    expect(zero(0)).toBeNull();
  });

  test("a spend with no budget and a plan with no limit have no edge", () => {
    expect(
      pressure({ kind: "spend", amount: money(5, "USD"), budget: null }),
    ).toBeNull();
    const plan = {
      kind: "plan" as const,
      price: money(21.99, "EUR"),
      per: "month" as const,
      renewsAt: null,
      extra: null,
    };
    expect(pressure(plan)).toBeNull();
    expect(meterLevel(plain, plan)).toBe("ok");
    expect(meterLevel(plain, { ...plan, extra: q(100, 100) })).toBe("limit");
  });
});

describe("a live balance's floor", () => {
  const decl = live({
    kind: "balance",
    label: "Acme balance",
    lowBelow: money(5, "USD"),
    everyMinutes: 360,
    cadence: "t",
  });
  const left = (usd: number, total: number | null = null): BalanceReading => ({
    kind: "balance",
    left: money(usd, "USD"),
    total: total === null ? null : money(total, "USD"),
    expiresAt: null,
  });

  test("a balance with no total warns at its floor and is at its limit at nothing left", () => {
    expect(meterLevel(decl, left(20))).toBe("ok");
    expect(meterLevel(decl, left(5.01))).toBe("ok");
    expect(meterLevel(decl, left(5))).toBe("warn");
    expect(meterLevel(decl, left(0.5))).toBe("warn");
    expect(meterLevel(decl, left(0))).toBe("limit");
  });

  test("with a total, the worse of its spent share and its floor", () => {
    // 4 of 100 left: 96% spent is warn already; the floor agrees.
    expect(meterLevel(decl, left(4, 100))).toBe("warn");
    // 6 of 10 left: 40% spent, above the floor.
    expect(meterLevel(decl, left(6, 10))).toBe("ok");
    // 4 of 10 left: 60% spent, but under the floor.
    expect(meterLevel(decl, left(4, 10))).toBe("warn");
  });

  test("a floor in another currency than the balance is a loud error", () => {
    expect(() =>
      meterLevel(decl, { ...left(1), left: money(1, "EUR") }),
    ).toThrow(/floor/);
  });

  test("a floor on a kind that has none does not compile", () => {
    const plan = live({
      kind: "plan",
      label: "x",
      everyMinutes: 60,
      cadence: "t",
      // @ts-expect-error -- only a balance has a floor
      lowBelow: money(1, "USD"),
    });
    expect(plan.kind).toBe("plan");
  });

  test("a live balance declares its floor, a live spend its period", () => {
    expect(() =>
      live({
        kind: "balance",
        label: "x",
        everyMinutes: 60,
        cadence: "t",
      } as never),
    ).toThrow();
    expect(() =>
      live({
        kind: "spend",
        label: "x",
        everyMinutes: 60,
        cadence: "t",
      } as never),
    ).toThrow();
  });
});

describe("quotaCrossings", () => {
  test("an increment crosses a line when before < line ≤ after", () => {
    expect(quotaCrossings({ limit: 100 }, 78, 79)).toEqual([]);
    expect(quotaCrossings({ limit: 100 }, 79, 80)).toEqual(["warn"]);
    expect(quotaCrossings({ limit: 100 }, 80, 81)).toEqual([]);
    expect(quotaCrossings({ limit: 100 }, 99, 100)).toEqual(["limit"]);
    expect(quotaCrossings({ limit: 100 }, 100, 101)).toEqual(["overage"]);
  });

  test("one large increment crosses every line it jumps", () => {
    expect(quotaCrossings({ limit: 100 }, 0, 150)).toEqual([
      "warn",
      "limit",
      "overage",
    ]);
  });

  test("the warn line rounds up: 80% of 3,000 is 2,400", () => {
    expect(quotaCrossings({ limit: 3000 }, 2399, 2400)).toEqual(["warn"]);
    expect(quotaCrossings({ limit: 5 }, 3, 4)).toEqual(["warn"]);
  });
});

describe("a declared warn line", () => {
  const stepDown = quota({
    label: "Text Search Pro",
    unit: "calls",
    limit: 5000,
    period: month("UTC"),
    onLimit: "allow-overage",
    warnAt: { units: 4800, why: "callers step down" },
  });

  test("the level and the report line both read it, not 80%", () => {
    expect(quotaWarnLine(stepDown)).toBe(4800);
    expect(meterLevel(stepDown, q(4000, 5000))).toBe("ok");
    expect(meterLevel(stepDown, q(4799, 5000))).toBe("ok");
    expect(meterLevel(stepDown, q(4800, 5000))).toBe("warn");
    expect(meterLevel(stepDown, q(5000, 5000))).toBe("limit");
    expect(quotaCrossings(stepDown, 3999, 4000)).toEqual([]);
    expect(quotaCrossings(stepDown, 4799, 4800)).toEqual(["warn"]);
  });

  test("a client quota without one warns at 80%", () => {
    const plainQuota = quota({
      label: "Emails",
      unit: "emails",
      limit: 100,
      period: month("UTC"),
      onLimit: "block",
    });
    expect(quotaWarnLine(plainQuota)).toBe(80);
    expect(meterLevel(plainQuota, q(79, 100))).toBe("ok");
    expect(meterLevel(plainQuota, q(80, 100))).toBe("warn");
  });

  test("a warn line at or past the limit, or not whole, is refused", () => {
    const at = (units: number) => () =>
      quota({
        label: "x",
        unit: "calls",
        limit: 10,
        period: month("UTC"),
        onLimit: "block",
        warnAt: { units, why: "w" },
      });
    expect(at(10)).toThrow(/below the limit/);
    expect(at(0)).toThrow(/below the limit/);
    expect(at(2.5)).toThrow(/below the limit/);
    expect(at(9)).not.toThrow();
  });
});

describe("readings refuse values that would mislead", () => {
  test("a balance with more left than its total, or two currencies, is refused", () => {
    const base = { kind: "balance", expiresAt: null } as const;
    expect(
      BalanceReadingSchema.safeParse({
        ...base,
        left: money(11, "EUR"),
        total: money(10, "EUR"),
      }).success,
    ).toBe(false);
    expect(
      BalanceReadingSchema.safeParse({
        ...base,
        left: money(1, "USD"),
        total: money(10, "EUR"),
      }).success,
    ).toBe(false);
    expect(
      BalanceReadingSchema.safeParse({
        ...base,
        left: money(1, "EUR"),
        total: money(10, "EUR"),
      }).success,
    ).toBe(true);
  });

  test("negative money is refused", () => {
    expect(
      SpendReadingSchema.safeParse({
        kind: "spend",
        amount: money(-1, "EUR"),
        budget: null,
      }).success,
    ).toBe(false);
  });
});
