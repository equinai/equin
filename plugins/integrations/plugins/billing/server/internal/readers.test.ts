import { describe, expect, test } from "bun:test";
import { live, quota, day, money, month } from "../../core";
import { declareExternalService, defineExternalService } from "./service";
import {
  BILLING_LEVEL_REPORT_KIND,
  BILLING_READ_FAILED_REPORT_KIND,
  defineBillingReader,
  dueMeters,
  liveReports,
} from "./readers";

const svc = declareExternalService({
  id: "acme",
  provider: "acme",
  account: "main",
  transport: "none",
  consoleUrl: "https://acme.test/billing",
  limits: {
    meters: {
      minutes: live({
        kind: "quota",
        label: "Acme minutes",
        everyMinutes: 360,
        cadence: "t",
      }),
    },
  },
  cost: {
    meters: {
      balance: live({
        kind: "balance",
        label: "Acme balance",
        lowBelow: money(5, "USD"),
        everyMinutes: 60,
        cadence: "t",
      }),
      spend: live({
        kind: "spend",
        label: "Acme spend",
        period: month("UTC"),
        everyMinutes: 360,
        cadence: "t",
      }),
    },
  },
});

const ctx = { now: new Date(), signal: new AbortController().signal };

describe("defineBillingReader", () => {
  test("a reading of another kind is a loud error, never stored", async () => {
    const reader = defineBillingReader(svc, "balance", async () => ({
      ok: true,
      reading: {
        kind: "spend",
        amount: { micros: 1, currency: "USD" },
        budget: null,
      },
    }));
    expect(reader.meter).toBe("acme.balance");
    await expect(reader.read(ctx)).rejects.toThrow(/balance meter/);
  });

  test("a failure passes through as the meter's state", async () => {
    const reader = defineBillingReader(svc, "minutes", async () => ({
      ok: false,
      reason: "no-credential",
      detail: "connect it",
    }));
    expect(await reader.read(ctx)).toEqual({
      ok: false,
      reason: "no-credential",
      detail: "connect it",
    });
  });
});

describe("a balance reader in another currency than its floor", () => {
  test("is refused before anything is stored", async () => {
    const reader = defineBillingReader(svc, "balance", async () => ({
      ok: true,
      reading: {
        kind: "balance",
        left: money(1, "EUR"),
        total: null,
        expiresAt: null,
      },
    }));
    await expect(reader.read(ctx)).rejects.toThrow(/USD floor/);
  });
});

describe("dueMeters", () => {
  const now = new Date("2026-12-11T12:07:00Z");
  const decl = (everyMinutes: number) =>
    live({ kind: "quota", label: "x", everyMinutes, cadence: "t" });
  test("never read, or read a cadence ago (with slack for the hourly beat), is due", () => {
    expect(
      dueMeters(
        [
          { id: "a", meter: decl(60), manual: null, live: null },
          {
            id: "b",
            meter: decl(60),
            manual: null,
            live: {
              latest: { at: "2026-12-11T11:08:00Z", result: { ok: true } },
            },
          },
          {
            id: "c",
            meter: decl(360),
            manual: null,
            live: {
              latest: { at: "2026-12-11T11:08:00Z", result: { ok: true } },
            },
          },
          // Due, but the user said they do not use it: never read.
          {
            id: "e",
            meter: decl(60),
            manual: {
              value: { kind: "not-held" },
              enteredAt: "2026-12-10T00:00:00.000Z",
            },
            live: null,
          },
          {
            id: "d",
            meter: quota({
              label: "q",
              unit: "u",
              limit: 1,
              period: day("UTC"),
              onLimit: "block",
            }),
            manual: null,
            live: null,
          },
        ],
        now,
      ),
    ).toEqual(["a", "b"]);
  });
  test("a read that never reached its provider is due at the next beat", () => {
    expect(
      dueMeters(
        [
          {
            id: "u",
            meter: decl(360),
            manual: null,
            live: {
              latest: {
                at: "2026-12-11T11:08:00Z",
                result: { ok: false, reason: "unreachable" },
              },
            },
          },
          {
            id: "r",
            meter: decl(360),
            manual: null,
            live: {
              latest: {
                at: "2026-12-11T11:08:00Z",
                result: { ok: false, reason: "refused" },
              },
            },
          },
        ],
        now,
      ),
    ).toEqual(["u"]);
  });
});

describe("liveReports", () => {
  const decls = svc.entry.meters;
  const now = new Date("2026-12-11T12:00:00Z");
  test("a refused or unreadable read files billing-read-failed", () => {
    const [r] = liveReports(
      "acme.balance",
      decls.balance,
      null,
      { ok: false, reason: "refused", detail: "401" },
      { now, previous: null },
    );
    expect(r?.kind).toBe(BILLING_READ_FAILED_REPORT_KIND);
  });
  test("a read that never reached the provider files nothing: the health row shows it", () => {
    expect(
      liveReports(
        "acme.balance",
        decls.balance,
        null,
        {
          ok: false,
          reason: "unreachable",
          detail: "could not reach api.acme.test",
          dial: {
            kind: "unreachable",
            host: "api.acme.test",
            code: "ENOTFOUND",
            at: now.getTime(),
          },
        },
        { now, previous: null },
      ),
    ).toEqual([]);
  });
  test("no credential files nothing: the meter is not set up, not failing", () => {
    expect(
      liveReports(
        "acme.balance",
        decls.balance,
        null,
        { ok: false, reason: "no-credential", detail: "connect it" },
        { now, previous: null },
      ),
    ).toEqual([]);
  });
  test("a credential lost after reading is a failure, filed", () => {
    const [r] = liveReports(
      "acme.balance",
      decls.balance,
      null,
      { ok: false, reason: "no-credential", detail: "connect it" },
      {
        now,
        previous: {
          kind: "balance",
          left: money(40, "USD"),
          total: null,
          expiresAt: null,
        },
      },
    );
    expect(r?.kind).toBe(BILLING_READ_FAILED_REPORT_KIND);
  });
  test("a quota near its limit files billing-level; an ok one files nothing", () => {
    const quotaAt = (used: number) => ({
      ok: true as const,
      reading: {
        kind: "quota" as const,
        used,
        limit: 100,
        unit: "min",
        resetsAt: "2027-01-01T00:00:00.000Z",
        forecastAtReset: null,
      },
    });
    expect(
      liveReports("acme.minutes", decls.minutes, null, quotaAt(10), {
        now,
        previous: null,
      }),
    ).toEqual([]);
    const [r] = liveReports("acme.minutes", decls.minutes, null, quotaAt(85), {
      now,
      previous: null,
    });
    expect(r?.kind).toBe(BILLING_LEVEL_REPORT_KIND);
    expect(r?.data).toMatchObject({
      level: "warn",
      edge: "2027-01-01T00:00:00.000Z",
    });
  });
  test("a balance that never expires files on the crossing, keyed by its day", () => {
    const bal = (usd: number) => ({
      kind: "balance" as const,
      left: money(usd, "USD"),
      total: null,
      expiresAt: null,
    });
    const read = (usd: number, previous: number | null, at = now) =>
      liveReports(
        "acme.balance",
        decls.balance,
        null,
        { ok: true, reading: bal(usd) },
        { now: at, previous: previous === null ? null : bal(previous) },
      );
    expect(read(40, null)).toEqual([]);
    const [warn] = read(3, 40);
    expect(warn?.data).toMatchObject({
      level: "warn",
      edge: "crossed 2026-12-11",
    });
    // Still under the floor: no new report each read.
    expect(read(2, 3)).toEqual([]);
    // Down to nothing: the limit is a new crossing.
    expect(read(0, 2)[0]?.data).toMatchObject({ level: "limit" });
    // Topped up, then a dip on a later day: a new report.
    expect(
      read(4, 50, new Date("2026-12-20T00:00:00Z"))[0]?.data,
    ).toMatchObject({ level: "warn", edge: "crossed 2026-12-20" });
  });
  test("a spend's level is keyed to its period: next month files anew", () => {
    const over = {
      ok: true as const,
      reading: {
        kind: "spend" as const,
        amount: money(95, "USD"),
        budget: money(100, "USD"),
      },
    };
    const [dec] = liveReports("acme.spend", decls.spend, null, over, {
      now,
      previous: null,
    });
    const [jan] = liveReports("acme.spend", decls.spend, null, over, {
      now: new Date("2027-01-02T00:00:00Z"),
      previous: null,
    });
    expect(dec?.data).toMatchObject({ level: "warn", edge: "2026-12" });
    expect(jan?.data).toMatchObject({ level: "warn", edge: "2027-01" });
  });
});

describe("a paid service read back by a live meter", () => {
  test("its client takes no charge and sends through", async () => {
    const sent: Request[] = [];
    const s = defineExternalService(
      {
        id: "acme-api",
        provider: "acme",
        account: "main",
        hosts: ["api.acme.dev", "*.cdn.acme.dev"],
        consoleUrl: "https://acme.dev/billing",
        limits: { none: "test" },
        cost: {
          meters: {
            balance: live({
              kind: "balance",
              label: "b",
              lowBelow: money(1, "USD"),
              everyMinutes: 60,
              cadence: "t",
            }),
          },
        },
      },
      {
        fetch: async (r) => {
          sent.push(r);
          return new Response("ok");
        },
        catalogue: () => ["acme-api"],
      },
    );
    const res = await s.fetch(new Request("https://img.cdn.acme.dev/x.png"));
    expect(await res.text()).toBe("ok");
    expect(sent).toHaveLength(1);
    expect(() => s.fetch(new Request("https://other.dev/"))).toThrow(
      /does not declare/,
    );
  });

  test("a host is a host name or *.domain, nothing else", () => {
    expect(() =>
      defineExternalService({
        id: "bad",
        provider: "p",
        account: "a",
        hosts: ["https://api.bad.dev"],
        consoleUrl: "https://bad.dev",
        cost: { free: "test" },
        limits: { none: "test" },
      }),
    ).toThrow(/host/);
  });
});
