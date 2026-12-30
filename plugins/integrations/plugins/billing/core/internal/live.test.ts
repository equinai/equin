import { describe, expect, test } from "bun:test";
import type { MeterRow } from "./live";
import { meterState, meterStatus } from "./live";
import { adaptedQuota, adaptedSpend, live, quota, rate } from "./meters";
import { money } from "./money";
import { day, month } from "./period";

const row = (counted: MeterRow["counted"]): MeterRow =>
  ({
    id: "resend.emails-day",
    label: "resend · emails-day",
    service: "resend",
    provider: "resend",
    account: "team",
    kind: "quota",
    source: "counted",
    consoleUrl: "https://resend.com/settings/billing",
    meter: quota({
      label: "Emails today",
      unit: "emails",
      limit: 100,
      period: day("UTC"),
      onLimit: "block",
    }),
    counted,
    notHeldSince: null,
    adapted: null,
    live: null,
  }) as MeterRow;

describe("meterState", () => {
  const now = new Date("2026-12-11T12:00:00Z");

  test("a count of the current period is the meter's use", () => {
    const s = meterState(
      row({
        periodKey: "2026-12-11",
        units: 42,
        updatedAt: "2026-12-11T11:00:00.000Z",
      }),
      now,
    );
    if (s.kind !== "reading") throw new Error("expected a reading");
    expect(s.reading).toMatchObject({ kind: "quota", used: 42, limit: 100 });
    expect(s.reading.kind === "quota" && s.reading.resetsAt).toBe(
      "2026-12-12T00:00:00.000Z",
    );
    expect(s.at).toBe("2026-12-11T11:00:00.000Z");
  });

  test("a count of an earlier period reads zero: the meter started over", () => {
    const s = meterState(
      row({
        periodKey: "2026-12-10",
        units: 99,
        updatedAt: "2026-12-10T23:00:00.000Z",
      }),
      now,
    );
    expect(s).toMatchObject({ reading: { used: 0 }, at: null });
  });

  test("never counted reads zero", () => {
    expect(meterState(row(null), now)).toMatchObject({ reading: { used: 0 } });
  });
});

describe("adapter meters", () => {
  const now = new Date("2026-12-11T12:00:00Z");
  const quotaRow = (adapted: MeterRow["adapted"]): MeterRow =>
    ({
      ...row(null),
      id: "google-maps-places.place-photo",
      meter: adaptedQuota({
        label: "Place Photos",
        unit: "calls",
        period: month("America/Los_Angeles"),
        ledger: "google_maps_usage",
      }),
      adapted,
    }) as MeterRow;

  test("the adapter's count and limit, in the current period", () => {
    const s = meterState(
      quotaRow({
        kind: "quota",
        periodKey: "2026-12",
        used: 900,
        limit: 950,
        at: "2026-12-11T10:00:00.000Z",
      }),
      now,
    );
    expect(s).toMatchObject({
      reading: { kind: "quota", used: 900, limit: 950 },
      at: "2026-12-11T10:00:00.000Z",
    });
    expect(meterStatus(s)).toBe("warn");
  });

  test("a state of an earlier period reads zero against the same limit", () => {
    const s = meterState(
      quotaRow({
        kind: "quota",
        periodKey: "2026-11",
        used: 900,
        limit: 950,
        at: "2026-11-30T10:00:00.000Z",
      }),
      now,
    );
    expect(s).toMatchObject({ reading: { used: 0, limit: 950 }, at: null });
  });

  test("a quota switched off (limit 0) has no edge", () => {
    const s = meterState(
      quotaRow({
        kind: "quota",
        periodKey: "2026-12",
        used: 3,
        limit: 0,
        at: null,
      }),
      now,
    );
    expect(meterStatus(s)).toBe("ok");
  });

  test("spend in the current period, zero in a new one", () => {
    const spendRow = (periodKey: string): MeterRow =>
      ({
        ...row(null),
        kind: "spend",
        meter: adaptedSpend({
          label: "Claude Code at API prices",
          period: month("UTC"),
          ledger: "the priced ledger",
          billed: false,
        }),
        adapted: {
          kind: "spend",
          periodKey,
          amount: { micros: 12_500_000, currency: "USD" },
          at: null,
        },
      }) as MeterRow;
    expect(meterState(spendRow("2026-12"), now)).toMatchObject({
      reading: { kind: "spend", amount: { micros: 12_500_000 } },
    });
    expect(meterState(spendRow("2026-11"), now)).toMatchObject({
      reading: { kind: "spend", amount: { micros: 0, currency: "USD" } },
    });
  });

  test("a spend's budget is its edge; an earlier month's reads zero against it", () => {
    const spendRow = (periodKey: string) =>
      ({
        ...row(null),
        id: "google-maps-places.overage",
        kind: "spend",
        meter: adaptedSpend({
          label: "Overage",
          period: month("America/Los_Angeles"),
          ledger: "test",
          billed: true,
        }),
        adapted: {
          kind: "spend",
          periodKey,
          amount: money(4.5, "EUR"),
          budget: money(5, "EUR"),
          at: "2026-12-11T10:00:00.000Z",
        },
      }) as MeterRow;
    const s = meterState(spendRow("2026-12"), now);
    expect(s).toMatchObject({
      reading: { amount: money(4.5, "EUR"), budget: money(5, "EUR") },
    });
    expect(meterStatus(s)).toBe("warn");
    expect(meterState(spendRow("2026-11"), now)).toMatchObject({
      reading: { amount: money(0, "EUR"), budget: money(5, "EUR") },
    });
  });

  test("an adapter meter without its adapter's state is a loud error", () => {
    expect(() => meterState(quotaRow(null), now)).toThrow(
      /without its adapter/,
    );
  });
});

describe("pace", () => {
  test("a counted quota on pace past its limit shows its pace, and does not warn on it", () => {
    // Half the day gone, 60 of 100 used: on pace for 120.
    const s = meterState(
      row({
        periodKey: "2026-12-11",
        units: 60,
        updatedAt: "2026-12-11T11:00:00.000Z",
      }),
      new Date("2026-12-11T12:00:00Z"),
    );
    expect(s).toMatchObject({ reading: { used: 60, forecastAtReset: 120 } });
    expect(meterStatus(s)).toBe("ok");
  });

  test("too early in the period, there is no pace", () => {
    const s = meterState(
      row({
        periodKey: "2026-12-11",
        units: 5,
        updatedAt: "2026-12-11T00:10:00.000Z",
      }),
      new Date("2026-12-11T00:30:00Z"),
    );
    expect(s).toMatchObject({ reading: { forecastAtReset: null } });
  });
});

describe("live meters", () => {
  const now = new Date("2026-12-11T12:00:00Z");
  const decl = live({
    kind: "balance",
    label: "Runware balance",
    lowBelow: money(2, "USD"),
    everyMinutes: 60,
    cadence: "test",
  });
  const liveRow = (
    l: MeterRow["live"],
    notHeldSince: string | null = null,
  ): MeterRow =>
    ({
      ...row(null),
      id: "runware.balance",
      kind: "balance",
      source: "live",
      meter: decl,
      notHeldSince,
      live: l,
    }) as MeterRow;
  const reading = {
    kind: "balance" as const,
    left: { micros: 4_000_000, currency: "USD" as const },
    total: null,
    expiresAt: null,
  };

  test("never read is pending, never a zero", () => {
    const s = meterState(liveRow(null), now);
    expect(s).toEqual({ kind: "not-read-yet" });
    expect(meterStatus(s)).toBe("pending");
  });

  test("a read that gave a reading is the meter's reading", () => {
    const s = meterState(
      liveRow({
        latest: {
          result: { ok: true, reading },
          at: "2026-12-11T11:00:00.000Z",
        },
        lastReading: { reading, at: "2026-12-11T11:00:00.000Z" },
      }),
      now,
    );
    expect(s).toMatchObject({
      kind: "reading",
      reading,
      at: "2026-12-11T11:00:00.000Z",
    });
    // $4 left, above its $2 floor.
    expect(meterStatus(s)).toBe("ok");
  });

  test("a balance with no total at its declared floor warns", () => {
    const low = { ...reading, left: money(1.5, "USD") };
    const s = meterState(
      liveRow({
        latest: {
          result: { ok: true, reading: low },
          at: "2026-12-11T11:00:00.000Z",
        },
        lastReading: { reading: low, at: "2026-12-11T11:00:00.000Z" },
      }),
      now,
    );
    expect(s).toMatchObject({ kind: "reading", level: "warn" });
    expect(meterStatus(s)).toBe("warn");
    // Two cadences on, the same reading is out of date whatever level it read.
    const later = meterState(
      liveRow({
        latest: {
          result: { ok: true, reading: low },
          at: "2026-12-11T11:00:00.000Z",
        },
        lastReading: { reading: low, at: "2026-12-11T11:00:00.000Z" },
      }),
      new Date("2026-12-11T13:30:00Z"),
    );
    expect(later).toMatchObject({ level: "warn" });
    expect(meterStatus(later)).toBe("stale");
  });

  test("no credential is not set up — not a failure, never attention", () => {
    const s = meterState(
      liveRow({
        latest: {
          result: {
            ok: false,
            reason: "no-credential",
            detail: "connect a key",
          },
          at: "2026-12-11T11:00:00.000Z",
        },
        lastReading: null,
      }),
      now,
    );
    expect(s).toEqual({
      kind: "not-set-up",
      detail: "connect a key",
      at: "2026-12-11T11:00:00.000Z",
    });
    expect(meterStatus(s)).toBe("not-set-up");
  });

  test("a credential lost after reading is a failure, not a meter never set up", () => {
    const s = meterState(
      liveRow({
        latest: {
          result: {
            ok: false,
            reason: "no-credential",
            detail: "connect a key",
          },
          at: "2026-12-11T11:00:00.000Z",
        },
        lastReading: { reading, at: "2026-12-10T11:00:00.000Z" },
      }),
      now,
    );
    expect(s).toMatchObject({ kind: "read-failed", reason: "no-credential" });
    expect(meterStatus(s)).toBe("failed");
  });

  test("a live meter the user does not use is not held, whatever was read", () => {
    const s = meterState(
      liveRow(
        {
          latest: {
            result: { ok: false, reason: "refused", detail: "401" },
            at: "2026-12-11T11:00:00.000Z",
          },
          lastReading: null,
        },
        "2026-12-11T11:30:00.000Z",
      ),
      now,
    );
    expect(s).toEqual({ kind: "not-held", at: "2026-12-11T11:30:00.000Z" });
    expect(meterStatus(s)).toBe("off");
  });

  test("a failed read is its state, with the last reading kept as old", () => {
    const s = meterState(
      liveRow({
        latest: {
          result: {
            ok: false,
            reason: "refused",
            detail: "check the key",
          },
          at: "2026-12-11T11:00:00.000Z",
        },
        lastReading: { reading, at: "2026-12-10T11:00:00.000Z" },
      }),
      now,
    );
    expect(s).toEqual({
      kind: "read-failed",
      reason: "refused",
      detail: "check the key",
      dial: null,
      at: "2026-12-11T11:00:00.000Z",
      last: { reading, at: "2026-12-10T11:00:00.000Z" },
    });
    expect(meterStatus(s)).toBe("failed");
  });

  test("a read that never reached its provider keeps the dial", () => {
    const dial = {
      kind: "unreachable" as const,
      host: "api.example.com",
      code: "ENOTFOUND" as const,
      at: Date.parse("2026-12-11T11:00:00.000Z"),
    };
    const s = meterState(
      liveRow({
        latest: {
          result: {
            ok: false,
            reason: "unreachable",
            detail: "could not reach api.example.com",
            dial,
          },
          at: "2026-12-11T11:00:00.000Z",
        },
        lastReading: null,
      }),
      now,
    );
    expect(s).toMatchObject({
      kind: "read-failed",
      reason: "unreachable",
      dial,
    });
    expect(meterStatus(s)).toBe("failed");
  });

  test("a live meter is read at most hourly", () => {
    expect(() =>
      live({
        kind: "spend",
        label: "x",
        period: month("UTC"),
        everyMinutes: 5,
        cadence: "too often",
      }),
    ).toThrow();
  });
});

describe("a live reading not refreshed", () => {
  test("reads out of date once two cadences pass with no new read", () => {
    const decl = live({
      kind: "spend",
      label: "s",
      period: month("UTC"),
      everyMinutes: 60,
      cadence: "t",
    });
    const reading = {
      kind: "spend" as const,
      amount: { micros: 1, currency: "USD" as const },
      budget: null,
    };
    const r = {
      ...row(null),
      source: "live",
      kind: "spend",
      meter: decl,
      live: {
        latest: {
          result: { ok: true as const, reading },
          at: "2026-12-11T10:00:00.000Z",
        },
        lastReading: { reading, at: "2026-12-11T10:00:00.000Z" },
      },
    } as MeterRow;
    expect(meterStatus(meterState(r, new Date("2026-12-11T11:30:00Z")))).toBe(
      "ok",
    );
    const late = meterState(r, new Date("2026-12-11T12:30:00Z"));
    expect(late).toMatchObject({
      staleSince: "2026-12-11T12:00:00.000Z",
    });
    expect(meterStatus(late)).toBe("stale");
  });
});

describe("a rate meter", () => {
  const decl = rate({
    label: "Units per user per minute",
    unit: "units",
    limit: 6000,
    windowSeconds: 60,
    per: "per account",
  });
  const rateRow = (counted: MeterRow["counted"]): MeterRow =>
    ({ ...row(counted), id: "gmail.user-rate", meter: decl }) as MeterRow;
  const now = new Date("2026-12-11T12:00:00Z");

  test("reads the day's busiest window against its limit, resetting at the UTC day", () => {
    const s = meterState(
      rateRow({
        periodKey: "2026-12-11",
        units: 4200,
        updatedAt: "2026-12-11T11:00:00.000Z",
      }),
      now,
    );
    expect(s).toMatchObject({
      kind: "reading",
      level: "ok",
      reading: {
        kind: "quota",
        used: 4200,
        limit: 6000,
        resetsAt: "2026-12-12T00:00:00.000Z",
        forecastAtReset: null,
      },
    });
  });

  test("an earlier day's peak reads zero today", () => {
    const s = meterState(
      rateRow({
        periodKey: "2026-12-10",
        units: 6000,
        updatedAt: "2026-12-10T11:00:00.000Z",
      }),
      now,
    );
    expect(s).toMatchObject({ reading: { used: 0 }, at: null });
  });

  test("a full window warns (calls waited) and never reads as spent", () => {
    for (const [units, status] of [
      [4900, "ok"],
      [6000, "warn"],
    ] as const) {
      const s = meterState(
        rateRow({
          periodKey: "2026-12-11",
          units,
          updatedAt: "2026-12-11T11:00:00.000Z",
        }),
        now,
      );
      expect(meterStatus(s)).toBe(status);
    }
  });
});
