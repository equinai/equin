/**
 * The metered client against a real Postgres (db-test-fixture, the REAL
 * migration chain): counting before the request, the blocking refusal (typed,
 * nothing sent, nothing counted), allow-overage, and the crossing reports —
 * each line filed once per period, at the increment that crossed it.
 *
 * Run: `./equin test plugins/integrations/plugins/billing`
 */
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { sql } from "drizzle-orm";
import {
  UnreachableError,
  unreachableCodeOf,
} from "@plugins/packages/plugins/unreachable/core";
import type { ServerReport } from "@plugins/framework/plugins/server-core/core";
import { clearListEntries } from "@plugins/framework/plugins/server-core/core/testing";
import { type TestDb } from "@plugins/database/plugins/db-test-fixture/server/testing";
import { createMigratedTestDb } from "@plugins/database/plugins/db-test-fixture/plugins/migrated/server/testing";
import {
  adaptedSpend,
  day,
  live,
  money,
  month,
  quota,
  rate,
  type Money,
} from "../../core";
import {
  CallNotSentError,
  defineExternalService,
  ExternalService,
  ServiceUnreachable,
} from "./service";
import { watchServiceCalls, type ServiceCallOutcome } from "./call-outcomes";

let t: TestDb;
let sent: Request[];
let reports: ServerReport[];
let now: Date;
/** What the fake provider answers: 200 unless a test says otherwise. */
let answer: () => Response;

beforeAll(async () => {
  t = await createMigratedTestDb({ prefix: "billing_service" });
});

afterAll(async () => {
  await t.drop();
});

beforeEach(async () => {
  await t.db.execute(sql.raw("DELETE FROM billing_counts"));
  sent = [];
  reports = [];
  now = new Date("2026-12-11T12:00:00Z");
  answer = () => new Response("{}", { status: 200 });
});

const deps = () => ({
  db: t.db,
  fetch: async (request: Request) => {
    sent.push(request);
    return answer();
  },
  now: () => now,
  report: (r: ServerReport) => {
    reports.push(r);
  },
});

const mail = () =>
  defineExternalService(
    {
      id: "mail",
      provider: "acme",
      account: "team",
      hosts: ["api.acme.test"],
      consoleUrl: "https://acme.test/billing",
      cost: { free: "test" },
      limits: {
        meters: {
          month: quota({
            label: "Test quota",
            unit: "emails",
            limit: 100,
            period: month("UTC"),
            onLimit: "block",
          }),
          day: quota({
            label: "Test quota",
            unit: "emails",
            limit: 5,
            period: day("UTC"),
            onLimit: "block",
          }),
        },
      },
    },
    deps(),
  );

const req = () => new Request("https://api.acme.test/send", { method: "POST" });
const both = [
  { meter: "month", units: 1 },
  { meter: "day", units: 1 },
] as const;

async function counts(): Promise<Record<string, number>> {
  const rows = await t.db.execute<{ count_key: string; units: number }>(
    sql.raw("SELECT count_key, units FROM billing_counts"),
  );
  return Object.fromEntries(
    rows.rows.map((r) => [r.count_key, Number(r.units)]),
  );
}

describe("service.fetch", () => {
  test("counts every charged meter, then sends", async () => {
    const res = await mail().fetch(req(), { charge: both });
    expect(res.ok).toBe(true);
    expect(sent).toHaveLength(1);
    expect(await counts()).toEqual({
      "mail.month@2026-12": 1,
      "mail.day@2026-12-11": 1,
    });
  });

  test("a count crossing warn files one report; the next increment in the period none", async () => {
    const s = mail();
    for (let i = 0; i < 3; i++) await s.fetch(req(), { charge: both });
    expect(reports).toEqual([]);
    await s.fetch(req(), { charge: both }); // day: 3 → 4 crosses ceil(0.8 × 5) = 4
    expect(
      reports.map((r) => [r.kind, (r.data as { crossing: string }).crossing]),
    ).toEqual([["billing-quota", "warn"]]);
    expect(reports[0]!.data).toMatchObject({
      meter: "mail.day",
      periodKey: "2026-12-11",
      used: 4,
      limit: 5,
      resetsAt: "2026-12-12T00:00:00.000Z",
    });
    await s.fetch(req(), { charge: both }); // 4 → 5: the limit
    expect(
      reports.map((r) => (r.data as { crossing: string }).crossing),
    ).toEqual(["warn", "limit"]);
  });

  test("a blocking quota refuses past its limit: typed, nothing sent, nothing counted", async () => {
    const s = mail();
    for (let i = 0; i < 5; i++) await s.fetch(req(), { charge: both });
    const before = await counts();
    sent = [];
    const res = await s.fetch(req(), { charge: both });
    expect(res).toEqual({
      ok: false,
      refused: "quota",
      meter: "mail.day",
      resetsAt: "2026-12-12T00:00:00.000Z",
    });
    expect(sent).toEqual([]);
    expect(await counts()).toEqual(before);
    // The refusal files the limit line again (same fingerprint as its crossing).
    expect(reports.at(-1)!.data).toMatchObject({
      meter: "mail.day",
      crossing: "limit",
      used: 5,
    });
  });

  test("a refusal rolls back the charges counted before it", async () => {
    // The month is spent; the day (counted first, in meter-id order) is not.
    await t.db.execute(
      sql.raw(
        "INSERT INTO billing_counts (count_key, meter, period_key, units) VALUES ('mail.month@2026-12', 'mail.month', '2026-12', 100)",
      ),
    );
    const res = await mail().fetch(req(), { charge: both });
    expect(res).toMatchObject({ ok: false, meter: "mail.month" });
    expect(await counts()).toEqual({ "mail.month@2026-12": 100 });
  });

  test("a charge the quota cannot take is refused and reported, though the limit line was never crossed", async () => {
    const s = mail();
    for (let i = 0; i < 3; i++) await s.fetch(req(), { charge: both });
    reports = [];
    const res = await s.fetch(req(), {
      charge: [{ meter: "day", units: 3 }],
    });
    expect(res).toMatchObject({ ok: false, meter: "mail.day" });
    expect(reports.map((r) => r.data)).toMatchObject([
      { meter: "mail.day", crossing: "limit", used: 3, limit: 5 },
    ]);
  });

  test("calls racing for the last unit: exactly one gets it", async () => {
    const s = mail();
    for (let i = 0; i < 4; i++) await s.fetch(req(), { charge: both });
    sent = [];
    const results = await Promise.all(
      Array.from({ length: 6 }, () => s.fetch(req(), { charge: both })),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(sent).toHaveLength(1);
    expect((await counts())["mail.day@2026-12-11"]).toBe(5);
    expect((await counts())["mail.month@2026-12"]).toBe(5);
  });

  test("a call needs no boot: nothing installed the build's list entries here", async () => {
    clearListEntries();
    expect(() => ExternalService.getContributions()).toThrow(/data list/);
    const s = defineExternalService(
      {
        id: "unbooted",
        provider: "acme",
        account: "x",
        hosts: ["unbooted.test"],
        consoleUrl: "https://unbooted.test",
        cost: { free: "test" },
        limits: { none: "test" },
      },
      deps(),
    );
    const res = await s.fetch(new Request("https://unbooted.test/"));
    expect(res.status).toBe(200);
    expect(sent).toHaveLength(1);
  });

  test("declarations are checked where they are written", () => {
    expect(() =>
      quota({
        label: "Test quota",
        unit: "x",
        limit: 1,
        period: day("Mars/Olympus"),
        onLimit: "block",
      }),
    ).toThrow();
    expect(() =>
      defineExternalService({
        id: "bad",
        provider: "p",
        account: "a",
        hosts: ["bad.test"],
        consoleUrl: "https://bad.test",
        cost: { free: "test" },
        limits: {
          meters: {
            "a.b": quota({
              label: "Test quota",
              unit: "x",
              limit: 1,
              period: day("UTC"),
              onLimit: "block",
            }),
          },
        },
      }),
    ).toThrow(/meter "a.b"/);
  });

  test("the next period starts over", async () => {
    const s = mail();
    for (let i = 0; i < 5; i++) await s.fetch(req(), { charge: both });
    now = new Date("2026-12-12T00:00:01Z");
    const res = await s.fetch(req(), { charge: both });
    expect(res.ok).toBe(true);
    expect((await counts())["mail.day@2026-12-12"]).toBe(1);
  });

  test("allow-overage lets the call through and files a critical report once", async () => {
    const s = defineExternalService(
      {
        id: "maps",
        provider: "google",
        account: "equin",
        hosts: ["maps.test"],
        consoleUrl: "https://console.test",
        cost: { free: "test" },
        limits: {
          meters: {
            loads: quota({
              label: "Test quota",
              unit: "loads",
              limit: 2,
              period: month("UTC"),
              onLimit: "allow-overage",
            }),
          },
        },
      },
      deps(),
    );
    const r = () => new Request("https://maps.test/x");
    for (let i = 0; i < 4; i++)
      expect(
        (await s.fetch(r(), { charge: [{ meter: "loads", units: 1 }] })).ok,
      ).toBe(true);
    expect(sent).toHaveLength(4);
    expect(reports.map((x) => x.kind)).toEqual([
      "billing-quota", // warn (2 of 2 crosses ceil(1.6) = 2 too)
      "billing-quota", // limit
      "billing-overage",
    ]);
  });

  test("a host the service does not declare is refused loudly", async () => {
    const thrown = await mail()
      .fetch(new Request("https://elsewhere.test/"), { charge: both })
      .then(
        () => null,
        (err: unknown) => err,
      );
    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toMatch(/does not declare/);
    expect(sent).toEqual([]);
    expect(await counts()).toEqual({});
  });

  test("a runtime-hosts service asks its plugin before each call, and refuses any other host", async () => {
    const own = defineExternalService(
      {
        id: "own-sites",
        provider: "self",
        account: "own",
        hosts: {
          runtime: "the user's deployed sites",
          allows: (host) => Promise.resolve(host === "site.test"),
        },
        consoleUrl: "https://own.test",
        cost: { free: "the user's own sites" },
        limits: { none: "test" },
      },
      deps(),
    );
    expect(own.entry.hosts).toEqual([]);
    expect(own.entry.runtimeHosts).toBe("the user's deployed sites");
    expect((await own.fetch(new Request("https://site.test/"))).status).toBe(
      200,
    );
    const thrown = await own.fetch(new Request("https://elsewhere.test/")).then(
      () => null,
      (err: unknown) => err,
    );
    expect(thrown).toBeInstanceOf(CallNotSentError);
    expect((thrown as Error).message).toMatch(/does not declare/);
  });

  test("a call that never reached the host throws ServiceUnreachable, its cause fetch's error", async () => {
    const raw = Object.assign(
      new TypeError("getaddrinfo ENOTFOUND free.test"),
      {
        code: "ENOTFOUND",
      },
    );
    const free = defineExternalService(
      {
        id: "free-api",
        provider: "acme",
        account: "public",
        hosts: ["free.test"],
        consoleUrl: "https://free.test",
        cost: { free: "test" },
        limits: { none: "test" },
      },
      { ...deps(), fetch: () => Promise.reject(raw) },
    );
    const thrown = await free.fetch(new Request("https://free.test/x")).then(
      () => null,
      (err: unknown) => err,
    );
    expect(thrown).toBeInstanceOf(ServiceUnreachable);
    expect(thrown).toBeInstanceOf(UnreachableError);
    expect(unreachableCodeOf(thrown)).toBe("ENOTFOUND");
    const u = thrown as ServiceUnreachable;
    expect(u.service).toBe("free-api");
    expect(u.host).toBe("free.test");
    expect(u.code).toBe("ENOTFOUND");
    expect(u.at).toBe(now.getTime());
    expect(u.cause).toBe(raw);
    expect(reports).toEqual([]);
  });

  test("any other fetch failure is thrown as fetch threw it", async () => {
    const reset = Object.assign(new TypeError("socket closed"), {
      code: "ECONNRESET",
    });
    const free = defineExternalService(
      {
        id: "free-api",
        provider: "acme",
        account: "public",
        hosts: ["free.test"],
        consoleUrl: "https://free.test",
        cost: { free: "test" },
        limits: { none: "test" },
      },
      { ...deps(), fetch: () => Promise.reject(reset) },
    );
    const thrown = await free.fetch(new Request("https://free.test/x")).then(
      () => null,
      (err: unknown) => err,
    );
    expect(thrown).toBe(reset);
  });

  test("every call's outcome reaches the watchers: reached, unreachable, or nothing for any other failure", async () => {
    const seen: ServiceCallOutcome[] = [];
    const unwatch = watchServiceCalls((o) => seen.push(o));
    let fail: unknown = null;
    const free = defineExternalService(
      {
        id: "free-api",
        provider: "acme",
        account: "public",
        hosts: ["free.test"],
        consoleUrl: "https://free.test",
        cost: { free: "test" },
        limits: { none: "test" },
      },
      {
        ...deps(),
        fetch: () =>
          fail === null
            ? Promise.resolve(new Response("", { status: 500 }))
            : Promise.reject(fail),
      },
    );
    try {
      // An error status is still an answer: the host was reached.
      await free.fetch(new Request("https://free.test/x"));
      fail = Object.assign(new TypeError("no route"), { code: "ENETUNREACH" });
      expect(
        await free.fetch(new Request("https://free.test/x")).then(
          () => null,
          (e: unknown) => e,
        ),
      ).toBeInstanceOf(Error);
      fail = Object.assign(new TypeError("socket closed"), {
        code: "ECONNRESET",
      });
      expect(
        await free.fetch(new Request("https://free.test/x")).then(
          () => null,
          (e: unknown) => e,
        ),
      ).toBeInstanceOf(Error);
    } finally {
      unwatch();
    }
    expect(seen).toHaveLength(2);
    expect(seen[0]).toEqual({
      kind: "reached",
      service: "free-api",
      host: "free.test",
      at: now.getTime(),
    });
    expect(seen[1]?.kind).toBe("unreachable");
    if (seen[1]?.kind === "unreachable")
      expect(seen[1].error.code).toBe("ENETUNREACH");
  });

  test("a free service takes no charge", async () => {
    const free = defineExternalService(
      {
        id: "free-api",
        provider: "acme",
        account: "public",
        hosts: ["free.test"],
        consoleUrl: "https://free.test",
        cost: { free: "a public API with no quota" },
        limits: { none: "test" },
      },
      deps(),
    );
    expect((await free.fetch(new Request("https://free.test/"))).status).toBe(
      200,
    );
    const freeReq = new Request("https://free.test/");
    // @ts-expect-error — a free service's fetch has no charge parameter
    void (() => free.fetch(freeReq, { charge: both }));
    // @ts-expect-error — a metered call without a charge has no spelling
    void (() => mail().fetch(req()));
    // @ts-expect-error — nor with an empty one
    void (() => mail().fetch(req(), { charge: [] }));
    // @ts-expect-error — a meter the service does not declare
    void (() => mail().fetch(req(), { charge: [{ meter: "week", units: 1 }] }));
  });

  test("a declared free call is sent and counts nothing; an undeclared one has no spelling", async () => {
    const maps = defineExternalService(
      {
        id: "maps",
        provider: "acme",
        account: "cloud",
        hosts: ["maps.acme.test"],
        consoleUrl: "https://acme.test/billing",
        cost: { uncounted: "test" },
        limits: {
          meters: {
            details: quota({
              label: "Details",
              unit: "calls",
              limit: 10,
              period: month("UTC"),
              onLimit: "allow-overage",
            }),
          },
        },
        freeCalls: {
          "details-ids":
            "the provider bills IDs-only calls at no cost, uncapped",
        },
      },
      deps(),
    );
    const mapsReq = () => new Request("https://maps.acme.test/place");
    const res = await maps.fetch(mapsReq(), { free: "details-ids" });
    expect(res.ok).toBe(true);
    expect(sent).toHaveLength(1);
    expect(await counts()).toEqual({});
    expect(maps.entry.freeCalls).toEqual({
      "details-ids": "the provider bills IDs-only calls at no cost, uncapped",
    });
    // @ts-expect-error — a free call the service does not declare
    void (() => maps.fetch(mapsReq(), { free: "details" }));
    // @ts-expect-error — a service declaring no free call has none
    void (() => mail().fetch(req(), { free: "details-ids" }));
    const cast = maps.fetch as (
      r: Request,
      o: { free: string },
    ) => Promise<unknown>;
    await expect(cast(mapsReq(), { free: "details" })).rejects.toThrow(
      /no free call "details"/,
    );
  });

  test("free calls are checked where they are written", () => {
    const base = {
      provider: "acme",
      account: "cloud",
      hosts: ["maps.acme.test"],
      consoleUrl: "https://acme.test/billing",
      cost: { uncounted: "test" },
    } as const;
    const details = quota({
      label: "Details",
      unit: "calls",
      limit: 10,
      period: month("UTC"),
      onLimit: "allow-overage",
    });
    expect(() =>
      defineExternalService({
        ...base,
        id: "maps",
        limits: { meters: { details } },
        freeCalls: { details: "clash" },
      }),
    ).toThrow(/both a meter and a free call/);
    expect(() =>
      defineExternalService({
        ...base,
        id: "maps",
        limits: { meters: { details } },
        freeCalls: { ids: " " },
      }),
    ).toThrow(/says why/);
    expect(() =>
      defineExternalService({
        ...base,
        id: "maps",
        limits: { none: "test" },
        freeCalls: { ids: "free" },
      }),
    ).toThrow(/freeCalls are for a service whose client counts/);
  });
});

describe("an overage budget", () => {
  let budget: Money;
  beforeEach(() => {
    budget = money(0.05, "EUR");
  });
  const LA = month("America/Los_Angeles");
  const spend = (period = LA) =>
    adaptedSpend({ label: "Overage", period, ledger: "test", billed: true });
  /** Two SKUs sharing one budget: €10 and €20 per 1,000 past 5 and 3 free calls. */
  const maps = (over: { overageBudget?: () => Money } = {}) =>
    defineExternalService(
      {
        id: "maps",
        provider: "google",
        account: "cloud",
        hosts: ["maps.test"],
        consoleUrl: "https://maps.test/billing",
        cost: { meters: { overage: spend() } },
        limits: {
          meters: {
            cheap: quota({
              label: "Cheap",
              unit: "calls",
              limit: 5,
              period: LA,
              onLimit: "overage-budget",
              overage: { meter: "overage", perThousand: money(10, "EUR") },
            }),
            dear: quota({
              label: "Dear",
              unit: "calls",
              limit: 3,
              period: LA,
              onLimit: "overage-budget",
              overage: { meter: "overage", perThousand: money(20, "EUR") },
            }),
          },
        },
        overageBudget: () => budget,
        ...over,
      },
      deps(),
    );
  const call = (meter: "cheap" | "dear", units = 1) =>
    maps().fetch(new Request("https://maps.test/x"), {
      charge: [{ meter, units }],
    });

  test("free calls cost nothing; past the allowance each adds its price, up to the shared budget, then nothing is sent", async () => {
    await call("cheap", 5);
    await call("dear", 3);
    expect(await counts()).toEqual({
      "maps.cheap@2026-12": 5,
      "maps.dear@2026-12": 3,
    });
    expect((await call("dear")).ok).toBe(true); // €0.02
    expect((await call("dear")).ok).toBe(true); // €0.04
    expect(sent).toHaveLength(4);
    // €0.06 would pass €0.05: refused, unsent, uncounted.
    expect(await call("dear")).toEqual({
      ok: false,
      refused: "quota",
      meter: "maps.dear",
      resetsAt: "2027-01-01T08:00:00.000Z",
    });
    // The other SKU's cheaper call still fits, to exactly the budget.
    expect((await call("cheap")).ok).toBe(true);
    expect((await call("cheap")).ok).toBe(false);
    expect(sent).toHaveLength(5);
    expect(await counts()).toEqual({
      "maps.cheap@2026-12": 6,
      "maps.dear@2026-12": 5,
      "maps.overage@2026-12": 50_000,
    });
    const crossings = reports.map((r) => [
      r.kind,
      (r.data as { meter: string }).meter,
      (r.data as { crossing: string }).crossing,
    ]);
    expect(crossings).toContainEqual(["billing-quota", "maps.dear", "warn"]);
    expect(crossings).toContainEqual([
      "billing-overage",
      "maps.dear",
      "overage",
    ]);
    expect(crossings).toContainEqual(["billing-quota", "maps.dear", "budget"]);
    expect(reports.at(-1)!.message).toContain("€0.05");
  });

  test("a charge spanning the allowance pays only for the units past it", async () => {
    expect((await call("cheap", 7)).ok).toBe(true);
    expect((await counts())["maps.overage@2026-12"]).toBe(20_000);
  });

  test("a budget of 0 blocks at the free allowance; raising it lets calls through", async () => {
    budget = money(0, "EUR");
    expect((await call("dear", 3)).ok).toBe(true);
    expect((await call("dear")).ok).toBe(false);
    budget = money(1, "EUR");
    expect((await call("dear")).ok).toBe(true);
    expect(sent).toHaveLength(2);
  });

  test("calls racing for the last of the shared budget cannot together pass it", async () => {
    await call("cheap", 5);
    await call("dear", 3);
    const s = maps();
    const all = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        s.fetch(new Request("https://maps.test/x"), {
          charge: [{ meter: i % 2 ? "cheap" : "dear", units: 1 }],
        }),
      ),
    );
    const c = await counts();
    const spent = c["maps.overage@2026-12"]!;
    expect(spent).toBeLessThanOrEqual(50_000);
    expect(all.filter((r) => r.ok)).toHaveLength(sent.length - 2);
    // What is counted as spent is exactly what the sent calls cost.
    expect(spent).toBe(
      (c["maps.cheap@2026-12"]! - 5) * 10_000 +
        (c["maps.dear@2026-12"]! - 3) * 20_000,
    );
  });

  test("the month turns on the meters' own clock, Pacific", async () => {
    now = new Date("2027-01-01T07:59:00Z"); // still December in Los Angeles
    budget = money(0, "EUR");
    await call("dear", 3);
    expect((await call("dear")).ok).toBe(false);
    now = new Date("2027-01-01T08:00:00Z");
    expect((await call("dear")).ok).toBe(true);
  });

  test("a budget in another currency than the price is refused, never converted", async () => {
    budget = money(5, "USD");
    await expect(call("dear", 4)).rejects.toThrow(/never converted/);
    expect(sent).toHaveLength(0);
    expect(await counts()).toEqual({});
  });

  test("declarations are checked where they are written", () => {
    expect(() => maps({ overageBudget: undefined })).toThrow(/both or neither/);
    const bad = (meter: string, period = LA) =>
      defineExternalService(
        {
          id: "maps",
          provider: "google",
          account: "cloud",
          hosts: ["maps.test"],
          consoleUrl: "https://maps.test/billing",
          cost: { meters: { overage: spend(period) } },
          limits: {
            meters: {
              calls: quota({
                label: "Calls",
                unit: "calls",
                limit: 5,
                period: LA,
                onLimit: "overage-budget",
                overage: { meter, perThousand: money(1, "EUR") },
              }),
            },
          },
          overageBudget: () => budget,
        },
        deps(),
      );
    expect(() => bad("nope")).toThrow(/not one of its adaptedSpend/);
    expect(() => bad("overage", month("UTC"))).toThrow(/same period/);
  });
});

describe("cost and limits", () => {
  const spec = {
    id: "free-api",
    provider: "acme",
    account: "public",
    hosts: ["free.test"],
    consoleUrl: "https://free.test",
  };

  test("are both answered, apart: a free service still declares its limits", () => {
    const svc = defineExternalService(
      {
        ...spec,
        cost: { free: "no call is billed" },
        limits: {
          meters: {
            rate: rate({
              label: "Units a minute",
              unit: "units",
              limit: 100,
              windowSeconds: 60,
              per: "per account",
            }),
          },
        },
      },
      deps(),
    );
    expect(svc.entry.cost).toEqual({ free: "no call is billed" });
    expect(svc.entry.limits).toEqual({ meters: ["rate"] });
    expect(Object.keys(svc.entry.meters)).toEqual(["rate"]);
  });

  test("a meter of the wrong side is refused (money is cost, caps are limits)", () => {
    expect(() =>
      defineExternalService(
        {
          ...spec,
          cost: {
            meters: {
              // @ts-expect-error — a quota is a limit, not a cost
              q: quota({
                label: "Q",
                unit: "u",
                limit: 1,
                period: day("UTC"),
                onLimit: "block",
              }),
            },
          },
          limits: { none: "test" },
        },
        deps(),
      ),
    ).toThrow(/a quota, and a service's cost are plan \/ balance \/ spend/);
    expect(() =>
      defineExternalService(
        {
          ...spec,
          cost: { free: "test" },
          limits: {
            meters: {
              // @ts-expect-error — a plan is a cost, not a limit
              p: live({
                kind: "plan",
                label: "P",
                everyMinutes: 60,
                cadence: "t",
              }),
            },
          },
        },
        deps(),
      ),
    ).toThrow(/a plan, and a service's limits are quota meters/);
  });

  test("one key on both sides, an empty set and an empty why are refused", () => {
    const q = quota({
      label: "Q",
      unit: "u",
      limit: 1,
      period: day("UTC"),
      onLimit: "block",
    });
    const spend = live({
      kind: "spend",
      label: "S",
      period: month("UTC"),
      everyMinutes: 60,
      cadence: "t",
    });
    expect(() =>
      defineExternalService(
        {
          ...spec,
          cost: { meters: { x: spend } },
          limits: { meters: { x: q } },
        },
        deps(),
      ),
    ).toThrow(/declared both as a cost and as a limit/);
    expect(() =>
      defineExternalService(
        { ...spec, cost: { free: "t" }, limits: { meters: {} } },
        deps(),
      ),
    ).toThrow(/limits \{ meters \} names at least one meter/);
    expect(() =>
      defineExternalService(
        { ...spec, cost: { free: "t" }, limits: { uncounted: " " } },
        deps(),
      ),
    ).toThrow(/its limits answer says why/);
  });
});

describe("provider refusals", () => {
  const free = () =>
    defineExternalService(
      {
        id: "free-api",
        provider: "acme",
        account: "public",
        hosts: ["free.test"],
        consoleUrl: "https://free.test",
        cost: { free: "test" },
        limits: { uncounted: "60 requests an hour" },
      },
      deps(),
    );

  test("a 429 files billing-refused, keyed per service and UTC day", async () => {
    answer = () => new Response("slow down", { status: 429 });
    const res = await free().fetch(
      new Request("https://free.test/v1/x?key=secret"),
    );
    // The caller still reads the whole answer.
    expect(await res.text()).toBe("slow down");
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      kind: "billing-refused",
      data: {
        service: "free-api",
        day: "2026-12-11",
        status: 429,
        endpoint: "GET free.test/v1/x",
        declared: "limits not counted: 60 requests an hour",
      },
    });
  });

  test("a 403 is a refusal only when it names a rate or quota limit", async () => {
    answer = () =>
      new Response(
        JSON.stringify({
          error: {
            code: 403,
            message: "User rate limit exceeded",
            errors: [{ reason: "userRateLimitExceeded" }],
          },
        }),
        { status: 403 },
      );
    await free().fetch(new Request("https://free.test/"));
    answer = () =>
      new Response(
        JSON.stringify({
          error: { code: 403, message: "Insufficient Permission" },
        }),
        { status: 403 },
      );
    await free().fetch(new Request("https://free.test/"));
    expect(
      reports.map((r) => [r.kind, (r.data as { status: number }).status]),
    ).toEqual([["billing-refused", 403]]);
  });

  test("refused() records a refusal answered inside a 200 (a batch part)", () => {
    free().refused(new Request("https://free.test/part", { method: "GET" }), {
      status: 429,
      detail: "rateLimitExceeded",
    });
    expect(reports[0]).toMatchObject({
      kind: "billing-refused",
      data: { endpoint: "GET free.test/part", detail: "rateLimitExceeded" },
    });
  });
});

describe("rate meters", () => {
  const svc = () =>
    defineExternalService(
      {
        id: "free-api",
        provider: "acme",
        account: "public",
        hosts: ["free.test"],
        consoleUrl: "https://free.test",
        cost: { free: "test" },
        limits: {
          meters: {
            "user-rate": rate({
              label: "Units a minute",
              unit: "units",
              limit: 100,
              windowSeconds: 60,
              per: "per account",
            }),
          },
        },
      },
      deps(),
    );
  const stored = async () =>
    (
      await t.db.execute<{ count_key: string; units: number }>(
        sql.raw(
          "SELECT count_key, units FROM billing_counts ORDER BY count_key",
        ),
      )
    ).rows;
  const settle = () => new Promise((r) => setTimeout(r, 50));

  test("observe keeps the day's busiest window, never a sum", async () => {
    const meter = svc().rate("user-rate");
    expect(meter.limit).toBe(100);
    meter.observe(40);
    await settle();
    meter.observe(70);
    meter.observe(30);
    await settle();
    expect(await stored()).toEqual([
      { count_key: "free-api.user-rate@2026-12-11", units: 70 },
    ]);
    now = new Date("2026-12-12T00:00:01Z");
    meter.observe(5);
    await settle();
    expect((await stored()).map((r) => [r.count_key, r.units])).toEqual([
      ["free-api.user-rate@2026-12-11", 70],
      ["free-api.user-rate@2026-12-12", 5],
    ]);
  });

  test("another process's higher peak is kept (greatest wins)", async () => {
    const a = svc().rate("user-rate");
    const b = svc().rate("user-rate");
    a.observe(90);
    await settle();
    b.observe(60);
    await settle();
    expect((await stored())[0]!.units).toBe(90);
  });

  test("only a declared rate meter has a handle", () => {
    // @ts-expect-error — not one of its rate meters
    expect(() => svc().rate("other")).toThrow(/not one of its rate meters/);
  });
});
