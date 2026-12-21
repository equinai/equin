import { describe, expect, test } from "bun:test";
import {
  callerOf,
  EGRESS_BYPASS_REPORT_KIND,
  EGRESS_RAW_REPORT_KIND,
  EGRESS_UNDECLARED_REPORT_KIND,
  egressReport,
  judgeEgress,
} from "./egress";
import type { ServiceEntry } from "./service";
import { month, rate } from "../../core";
import { adaptedQuota } from "../../core/internal/meters";

const entry = (id: string, hosts: string[], paid: boolean): ServiceEntry => ({
  id,
  provider: id,
  account: "a",
  transport: "http",
  hosts,
  consoleUrl: "https://x.dev",
  cost: paid ? { meters: [] } : { free: "test" },
  limits: { none: "test" },
  meters: {},
});
const catalogue = [
  entry("paid", ["api.paid.dev", "*.img.paid.dev"], true),
  entry("free", ["registry.free.dev"], false),
];

describe("judgeEgress", () => {
  test("local hosts and IP literals (safeFetch's pinned dials) are internal", () => {
    for (const h of [
      "localhost",
      "equin.localhost",
      "127.0.0.1",
      "93.184.216.34",
      "[::1]",
      "box.internal",
      "agent-browser",
    ])
      expect(judgeEgress(catalogue, h, null).kind).toBe("internal");
  });
  test("a paid host through its client is fine; around it, a bypass", () => {
    expect(judgeEgress(catalogue, "api.paid.dev", "paid").kind).toBe(
      "through-client",
    );
    expect(judgeEgress(catalogue, "a.img.paid.dev", null)).toEqual({
      kind: "bypass",
      service: "paid",
    });
    // Another service's client scope does not cover it.
    expect(judgeEgress(catalogue, "api.paid.dev", "free").kind).toBe("bypass");
  });
  test("a runtime-hosts service's client scope covers the host its plugin allowed", () => {
    const own: ServiceEntry = {
      ...entry("own", [], false),
      runtimeHosts: "the user's deployed sites",
    };
    expect(judgeEgress([own], "site.example", "own").kind).toBe(
      "through-client",
    );
    expect(judgeEgress([own], "site.example", null).kind).toBe("undeclared");
  });
  test("a free service whose limits equin counts is a bypass raw (Places, Gmail)", () => {
    const places: ServiceEntry = {
      ...entry("places", ["places.api.dev"], false),
      cost: { uncounted: "billed past its free caps" },
      limits: { meters: ["sku"] },
      meters: {
        sku: adaptedQuota({
          label: "SKU",
          unit: "calls",
          period: month("UTC"),
          ledger: "a ledger",
        }),
      },
    };
    const gmail: ServiceEntry = {
      ...entry("gmail", ["gmail.api.dev"], false),
      limits: { meters: ["user-rate"] },
      meters: {
        "user-rate": rate({
          label: "Units a minute",
          unit: "units",
          limit: 6000,
          windowSeconds: 60,
          per: "per account",
        }),
      },
    };
    expect(judgeEgress([places], "places.api.dev", null).kind).toBe("bypass");
    expect(judgeEgress([gmail], "gmail.api.dev", null).kind).toBe("bypass");
  });
  test("a free host is fine raw; an unknown one is undeclared", () => {
    expect(judgeEgress(catalogue, "registry.free.dev", null).kind).toBe("free");
    expect(judgeEgress(catalogue, "api.unknown.dev", null).kind).toBe(
      "undeclared",
    );
  });
});

describe("egressReport", () => {
  test("files the census kinds, nothing for internal or client calls", () => {
    expect(egressReport({ kind: "undeclared" }, "h", "c")?.kind).toBe(
      EGRESS_UNDECLARED_REPORT_KIND,
    );
    expect(
      egressReport({ kind: "bypass", service: "paid" }, "h", "c")?.kind,
    ).toBe(EGRESS_BYPASS_REPORT_KIND);
    expect(
      egressReport({ kind: "free", service: "free" }, "h", "c"),
    ).toMatchObject({
      kind: EGRESS_RAW_REPORT_KIND,
      data: { host: "h", caller: "c", service: "free" },
    });
    expect(egressReport({ kind: "through-client" }, "h", "c")).toBeNull();
    expect(egressReport({ kind: "internal" }, "h", "c")).toBeNull();
  });
});

describe("callerOf", () => {
  test("the first frame outside the audit, as a repo path or an npm package", () => {
    const stack = [
      "Error",
      "    at audited (/repo/plugins/integrations/plugins/billing/machine/internal/audit.ts:60:20)",
      "    at send (/repo/plugins/integrations/plugins/resend/server/internal/send-email.ts:12:5)",
    ].join("\n");
    expect(callerOf(stack, ["billing/machine/internal/audit.ts"])).toBe(
      "plugins/integrations/plugins/resend/server/internal/send-email.ts",
    );
    const sdk = [
      "Error",
      "    at audited (/repo/plugins/integrations/plugins/billing/machine/internal/audit.ts:60:20)",
      "    at request (/repo/node_modules/@octokit/request/dist/index.js:1:1)",
    ].join("\n");
    expect(callerOf(sdk, ["billing/machine/internal/audit.ts"])).toBe(
      "npm:@octokit/request",
    );
  });
});
