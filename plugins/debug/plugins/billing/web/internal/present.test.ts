import { describe, expect, test } from "bun:test";
import {
  adaptedSpend,
  live,
  money,
  month,
  type MeterRow,
  type Reading,
} from "@plugins/integrations/plugins/billing/core";
import {
  billingItems,
  conditionKey,
  newestDial,
  readingText,
  summarize,
  worstStatus,
} from "./present";

const now = new Date("2026-12-11T12:00:00Z");

/** A live meter read just now (`null`: not read yet, a plan). */
function row(id: string, reading: Reading | null): MeterRow {
  const kind = reading?.kind ?? "plan";
  const at = "2026-12-11T11:30:00.000Z";
  const base = { label: id, everyMinutes: 60, cadence: "test" };
  return {
    id,
    label: id,
    service: id,
    provider: "p",
    account: "",
    kind,
    source: "live",
    consoleUrl: "https://example.com/billing",
    meter:
      kind === "balance"
        ? live({
            ...base,
            kind,
            lowBelow: money(
              0,
              reading?.kind === "balance" ? reading.left.currency : "USD",
            ),
          })
        : kind === "spend"
          ? live({ ...base, kind, period: month("UTC") })
          : live({ ...base, kind }),
    counted: null,
    notHeldSince: null,
    adapted: null,
    live:
      reading === null
        ? null
        : {
            latest: { result: { ok: true, reading }, at },
            lastReading: { reading, at },
          },
  } as MeterRow;
}

/** A live balance meter with the given state. */
function liveRow(id: string, state: MeterRow["live"]): MeterRow {
  return {
    ...row(id, null),
    kind: "balance",
    source: "live",
    meter: live({
      kind: "balance",
      label: id,
      lowBelow: money(1, "USD"),
      everyMinutes: 60,
      cadence: "test",
    }),
    live: state,
  } as MeterRow;
}

describe("summarize", () => {
  test("totals stay per currency, never converted; a yearly plan counts a twelfth", () => {
    const items = billingItems(
      [
        row("a", {
          kind: "plan",
          price: money(21.99, "EUR"),
          per: "month",
          renewsAt: "2027-01-03T00:00:00.000Z",
          extra: null,
        }),
        row("b", {
          kind: "plan",
          price: money(120, "USD"),
          per: "year",
          renewsAt: "2026-12-21T00:00:00.000Z",
          extra: null,
        }),
        row("c", {
          kind: "balance",
          left: money(1, "EUR"),
          total: money(10, "EUR"),
          expiresAt: null,
        }),
      ],
      now,
    );
    const s = summarize(items, now);
    expect(s.subscriptions).toBe("€21.99 · $10");
    expect(s.nextRenewal?.label).toBe("b");
    expect(s.credits).toBe("€1");
    // 90% of the credit is spent: near its edge.
    expect(s.attention.map((i) => i.row.id)).toEqual(["c"]);
    expect(worstStatus(items)).toBe("warn");
  });

  test("spend a plan pays for is not pay-as-you-go; a meter not held needs no look", () => {
    const unbilled = {
      ...row("claude", null),
      kind: "spend",
      source: "counted",
      meter: adaptedSpend({
        label: "Claude Code at API prices",
        period: month("UTC"),
        ledger: "ledger",
        billed: false,
      }),
      adapted: {
        kind: "spend",
        periodKey: "2026-12",
        amount: money(300, "USD"),
        at: null,
      },
    } as MeterRow;
    const billed = row("vps", {
      kind: "spend",
      amount: money(4, "EUR"),
      budget: null,
    });
    const notHeld = {
      ...row("ai-pro", null),
      notHeldSince: "2026-12-10T00:00:00.000Z",
    } as MeterRow;
    const items = billingItems([unbilled, billed, notHeld], now);
    const s = summarize(items, now);
    expect(s.spend).toBe("€4");
    expect(s.attention).toEqual([]);
    expect(worstStatus(items)).toBe("ok");
  });

  test("a failed live read needs a look and adds nothing, even with a last reading", () => {
    const failed = liveRow("runware", {
      latest: {
        result: { ok: false, reason: "refused", detail: "check the key" },
        at: "2026-12-11T09:00:00.000Z",
      },
      lastReading: {
        reading: {
          kind: "balance",
          left: money(5, "USD"),
          total: null,
          expiresAt: null,
        },
        at: "2026-12-10T09:00:00.000Z",
      },
    });
    const items = billingItems([failed], now);
    const s = summarize(items, now);
    expect(items[0]!.status).toBe("failed");
    expect(s.credits).toBeNull();
    expect(s.attention.map((i) => i.status)).toEqual(["failed"]);
    expect(worstStatus(items)).toBe("failed");
  });

  test("a live meter equin holds no credential for is not set up: no look, no total", () => {
    const notSetUp = liveRow("runware", {
      latest: {
        result: { ok: false, reason: "no-credential", detail: "set a key" },
        at: "2026-12-11T09:00:00.000Z",
      },
      lastReading: null,
    });
    const items = billingItems([notSetUp], now);
    const s = summarize(items, now);
    expect(items[0]!.status).toBe("not-set-up");
    expect(s.attention).toEqual([]);
    expect(s.credits).toBeNull();
    expect(worstStatus(items)).toBe("ok");
  });

  test("a live meter not read yet waits quietly; a balance with no total reads what is left", () => {
    const pending = liveRow("queued", null);
    const read = liveRow("read", {
      latest: {
        result: {
          ok: true,
          reading: {
            kind: "balance",
            left: money(7, "USD"),
            total: null,
            expiresAt: null,
          },
        },
        // Within two cadences (60 min each): still current.
        at: "2026-12-11T11:30:00.000Z",
      },
      lastReading: null,
    });
    const items = billingItems([pending, read], now);
    const s = summarize(items, now);
    expect(items.map((i) => i.status)).toEqual(["pending", "ok"]);
    expect(s.attention).toEqual([]);
    expect(worstStatus(items)).toBe("ok");
    expect(s.credits).toBe("$7");
    const state = items[1]!.state;
    if (state.kind !== "reading") throw new Error("expected a reading");
    expect(readingText(state.reading)).toBe("$7 left");
  });
});

describe("conditionKey", () => {
  test("names the meter, its status and the period it belongs to", () => {
    const resetsAt = "2027-01-01T00:00:00.000Z";
    const [near] = billingItems(
      [
        row("m", {
          kind: "quota",
          used: 90,
          limit: 100,
          unit: "calls",
          resetsAt,
          forecastAtReset: null,
        }),
      ],
      now,
    );
    expect(conditionKey(near!)).toBe(`m:warn@${resetsAt}`);
  });
});

describe("newestDial", () => {
  const dialAt = (host: string, at: string) => ({
    kind: "unreachable" as const,
    host,
    code: "ENOTFOUND" as const,
    at: Date.parse(at),
  });
  const unreachable = (id: string, at: string) =>
    liveRow(id, {
      latest: {
        result: {
          ok: false,
          reason: "unreachable",
          detail: "could not reach",
          dial: dialAt(id, at),
        },
        at,
      },
      lastReading: null,
    });

  test("every failing meter never reached its provider: the newest dial explains them", () => {
    const items = billingItems(
      [
        unreachable("a", "2026-12-11T09:00:00.000Z"),
        unreachable("b", "2026-12-11T10:00:00.000Z"),
      ],
      now,
    );
    expect(newestDial(summarize(items, now).attention)).toEqual(
      dialAt("b", "2026-12-11T10:00:00.000Z"),
    );
  });

  test("one meter failing for its own reason keeps the row's own failure", () => {
    const refused = liveRow("c", {
      latest: {
        result: { ok: false, reason: "refused", detail: "401" },
        at: "2026-12-11T09:00:00.000Z",
      },
      lastReading: null,
    });
    const items = billingItems(
      [unreachable("a", "2026-12-11T09:00:00.000Z"), refused],
      now,
    );
    expect(newestDial(summarize(items, now).attention)).toBeNull();
  });
});
