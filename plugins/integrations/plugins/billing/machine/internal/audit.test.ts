import { describe, expect, mock, test } from "bun:test";
import type { ServerReport } from "@plugins/framework/plugins/server-core/core";
import {
  contentFetchOf,
  safeFetch,
  SsrfError,
  type ContentFetch,
} from "@plugins/infra/plugins/safe-fetch/server";
import type { ServiceEntry } from "../../server/internal/service";
import { EgressRefusedError } from "../../server/internal/egress";
import { createAuditedFetch } from "./audit";

const entry = (id: string, hosts: string[], paid: boolean): ServiceEntry => ({
  id,
  provider: id,
  account: "a",
  transport: "http",
  hosts,
  consoleUrl: "https://console.dev",
  cost: paid ? { meters: [] } : { free: "test" },
  limits: { uncounted: "60 requests an hour" },
  meters: {},
});
const catalogue = [
  entry("paid", ["api.paid.dev", "*.img.paid.dev"], true),
  entry("free", ["registry.free.dev"], false),
];

function harness(
  answer: () => Response,
  inScope: string | null = null,
  content: ContentFetch | null = null,
) {
  const reports: ServerReport[] = [];
  const sent: string[] = [];
  const audited = createAuditedFetch(
    (async (input: Parameters<typeof fetch>[0]) => {
      sent.push(String(input instanceof Request ? input.url : input));
      return answer();
    }) as typeof fetch,
    {
      catalogue,
      inScope: () => inScope,
      contentOf: () => content,
      report: (r) => reports.push(r),
      now: () => new Date("2026-12-11T10:00:00Z"),
    },
  );
  return { audited, reports, sent };
}

const kinds = (reports: ServerReport[]) => reports.map((r) => r.kind);

describe("the audited fetch records refusals made around every client", () => {
  test("a raw call to a free declared host refused with 429 files billing-refused for its service", async () => {
    const h = harness(() => new Response("slow down", { status: 429 }));
    const res = await h.audited("https://registry.free.dev/pkg?key=secret", {
      method: "post",
    });
    // The caller still reads the whole answer.
    expect(await res.text()).toBe("slow down");
    expect(kinds(h.reports)).toEqual(["egress-raw", "billing-refused"]);
    expect(h.reports[1]).toMatchObject({
      kind: "billing-refused",
      data: {
        service: "free",
        day: "2026-12-11",
        status: 429,
        endpoint: "POST registry.free.dev/pkg",
        declared: "limits not counted: 60 requests an hour",
      },
    });
    // The caller is the module that called fetch, never the audit.
    const caller = (h.reports[1]!.data as { caller: string }).caller;
    expect(caller).not.toBe("client");
    expect(caller).toContain("audit.test.ts");
  });

  test("a call to a host no service declares is refused, never sent, and files the census report once", async () => {
    const h = harness(() => new Response("", { status: 200 }));
    for (let i = 0; i < 2; i++)
      await expect(
        h.audited(new Request("https://api.unknown.dev/v1")),
      ).rejects.toThrow(EgressRefusedError);
    await Promise.resolve();
    expect(h.sent).toEqual([]);
    expect(kinds(h.reports)).toEqual(["egress-undeclared-host"]);
    expect(h.reports[0]!.data).toMatchObject({
      host: "api.unknown.dev",
      service: null,
    });
  });

  test("a paid host reached around its client is refused, never sent, and files the bypass", async () => {
    const h = harness(() => new Response("", { status: 200 }));
    let thrown: unknown = null;
    try {
      await h.audited("https://api.paid.dev/x");
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(EgressRefusedError);
    expect((thrown as EgressRefusedError).message).toContain("api.paid.dev");
    expect((thrown as EgressRefusedError).message).toContain("paid");
    // No network error code: it can never be read as the machine being offline.
    expect((thrown as { code?: unknown }).code).toBeUndefined();
    expect(h.sent).toEqual([]);
    expect(kinds(h.reports)).toEqual(["egress-bypass"]);
  });

  test("the paid host through its own client is sent", async () => {
    const h = harness(() => new Response("ok", { status: 200 }), "paid");
    expect(await (await h.audited("https://api.paid.dev/x")).text()).toBe("ok");
    expect(h.sent).toEqual(["https://api.paid.dev/x"]);
    expect(h.reports).toEqual([]);
  });

  test("a raw call to a free declared host is sent and files the egress-raw census once", async () => {
    const h = harness(() => new Response("ok", { status: 200 }));
    for (let i = 0; i < 2; i++)
      expect(
        await (await h.audited("https://registry.free.dev/a")).text(),
      ).toBe("ok");
    expect(h.sent).toHaveLength(2);
    expect(kinds(h.reports)).toEqual(["egress-raw"]);
    expect(h.reports[0]!.data).toMatchObject({
      host: "registry.free.dev",
      service: "free",
    });
    expect((h.reports[0]!.data as { caller: string }).caller).toContain(
      "audit.test.ts",
    );
  });

  test("a 403 for permission and a 200 are not refusals", async () => {
    let status = 403;
    const h = harness(
      () => new Response("Insufficient Permission", { status }),
    );
    await h.audited("https://registry.free.dev/a");
    status = 200;
    await h.audited("https://registry.free.dev/b");
    // Only the census (once for both calls): no billing-refused.
    expect(kinds(h.reports)).toEqual(["egress-raw"]);
    expect(h.sent).toHaveLength(2);
  });

  test("a call through its client is left to the client: no second report", async () => {
    const h = harness(() => new Response("", { status: 429 }), "free");
    await h.audited("https://registry.free.dev/a");
    expect(h.reports).toEqual([]);
  });

  test("internal hosts are never read", async () => {
    const h = harness(() => new Response("", { status: 429 }));
    await h.audited("http://equin.localhost:1234/api");
    await h.audited("http://127.0.0.1/x");
    expect(h.reports).toEqual([]);
  });

  test("a dial pinned to an IP is judged by its Host when a service declares it", async () => {
    const h = harness(() => new Response("", { status: 429 }));
    await h.audited("https://93.184.216.34/pkg", {
      headers: { host: "registry.free.dev" },
    });
    expect(kinds(h.reports)).toEqual(["egress-raw", "billing-refused"]);
    expect(h.reports[1]).toMatchObject({
      kind: "billing-refused",
      data: { service: "free", endpoint: "GET registry.free.dev/pkg" },
    });
  });

  test("a pinned dial to a host no service declares stays internal (a user-given URL)", async () => {
    const h = harness(() => new Response("", { status: 429 }));
    await h.audited("https://93.184.216.34/page", {
      headers: { host: "someones-blog.example" },
    });
    expect(h.reports).toEqual([]);
  });

  /** safeFetch's mark, asked for by Mail's image proxy. */
  const askedByMail = (): ContentFetch => {
    const askedAt = new Error();
    askedAt.stack = [
      "Error",
      "    at safeFetch (/repo/plugins/infra/plugins/safe-fetch/server/internal/ssrf.ts:9:9)",
      "    at handleImage (/repo/plugins/apps/plugins/mail/plugins/reader/machine/internal/image.ts:114:5)",
    ].join("\n");
    return { askedAt, by: "url" };
  };
  const pinned = (host: string) => ({ headers: { host } });

  test("a URL from content on a free declared host is sent, with no census", async () => {
    const h = harness(() => new Response("png"), null, askedByMail());
    const res = await h.audited(
      "https://93.184.216.34/a.png",
      pinned("registry.free.dev"),
    );
    expect(await res.text()).toBe("png");
    expect(h.reports).toEqual([]);
  });

  test("a rate refusal it meets is not equin's quota: nothing filed", async () => {
    const h = harness(
      () => new Response("", { status: 429 }),
      null,
      askedByMail(),
    );
    await h.audited("https://93.184.216.34/a.png", pinned("registry.free.dev"));
    expect(h.reports).toEqual([]);
  });

  test("a sender naming many subdomains of a paid service files one report", async () => {
    const h = harness(() => new Response("png"), null, askedByMail());
    for (const host of ["a.img.paid.dev", "b.img.paid.dev"])
      await expect(
        h.audited("https://93.184.216.34/a.png", pinned(host)),
      ).rejects.toThrow(SsrfError);
    expect(kinds(h.reports)).toEqual(["egress-bypass"]);
  });

  test("a URL from content on a paid host is refused as a blocked URL, naming safeFetch's caller", async () => {
    const h = harness(() => new Response("png"), null, askedByMail());
    await expect(
      h.audited("https://93.184.216.34/a.png", pinned("api.paid.dev")),
    ).rejects.toThrow(SsrfError);
    expect(h.sent).toEqual([]);
    expect(kinds(h.reports)).toEqual(["egress-bypass"]);
    expect(h.reports[0]!.data).toMatchObject({
      host: "api.paid.dev",
      content: true,
      caller:
        "plugins/apps/plugins/mail/plugins/reader/machine/internal/image.ts",
    });
  });
});

describe("the real safeFetch under the audit", () => {
  test("content passes on a free host, is refused on a paid one a redirect names, and the report names this file", async () => {
    await mock.module("node:dns/promises", () => ({
      lookup: async () => [{ address: "93.184.216.34", family: 4 }],
    }));
    const realFetch = globalThis.fetch;
    const reports: ServerReport[] = [];
    const sent: string[] = [];
    const audited = createAuditedFetch(
      (async (input: unknown) => {
        sent.push(String(input));
        return String(input).endsWith("/hop")
          ? new Response(null, {
              status: 302,
              headers: { location: "https://api.paid.dev/x" },
            })
          : new Response("png");
      }) as typeof fetch,
      {
        catalogue,
        inScope: () => null,
        contentOf: contentFetchOf,
        report: (r) => reports.push(r),
        now: () => new Date(),
      },
    );
    globalThis.fetch = Object.assign(audited, realFetch);
    try {
      const res = await safeFetch("https://registry.free.dev/a.png");
      expect(await res.text()).toBe("png");
      expect(reports).toEqual([]);
      await expect(safeFetch("https://registry.free.dev/hop")).rejects.toThrow(
        SsrfError,
      );
    } finally {
      globalThis.fetch = realFetch;
    }
    expect(sent).toEqual([
      "https://93.184.216.34/a.png",
      "https://93.184.216.34/hop",
    ]);
    expect(kinds(reports)).toEqual(["egress-bypass"]);
    expect((reports[0]!.data as { caller: string }).caller).toContain(
      "audit.test.ts",
    );
  });
});
