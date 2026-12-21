import { describe, expect, test } from "bun:test";
import {
  declareBrowserService,
  declareDownloadService,
  externalServiceSpec,
  type PageService,
} from "./entry";

const words = {
  provider: "p",
  account: "public",
  consoleUrl: "https://example.com/",
  cost: { free: "free" },
  limits: { none: "none" },
} as const;

describe("declareBrowserService", () => {
  test("declares a browser service with exact hosts", () => {
    const s = declareBrowserService({
      id: "tiles",
      hosts: ["tiles.example.com"],
      ...words,
    });
    expect(s.entry.transport).toBe("browser");
    expect(s.hosts).toEqual(["tiles.example.com"]);
    const page: PageService = s;
    expect(page.id).toBe("tiles");
  });

  test("refuses a wildcard host and an empty host list", () => {
    expect(() =>
      declareBrowserService({ id: "wild", hosts: ["*.example.com"], ...words }),
    ).toThrow(/exact hosts/);
    expect(() =>
      declareBrowserService({ id: "none", hosts: [], ...words }),
    ).toThrow(/at least one host/);
  });

  test("a page names only a browser service or an http spec", () => {
    const spec: PageService = externalServiceSpec({
      id: "cdn",
      hosts: ["cdn.example.com"],
      ...words,
    });
    expect(spec.hosts).toEqual(["cdn.example.com"]);
    // @ts-expect-error a download service is not reached by a page
    const download: PageService = declareDownloadService({
      id: "dl",
      hosts: ["dl.example.com"],
      ...words,
    });
    // @ts-expect-error a look-alike object has no spelling
    const lookAlike: PageService = { id: "x", hosts: ["x.example.com"] };
    expect([download.id, lookAlike.id]).toEqual(["dl", "x"]);
  });
});
