import { describe, expect, test } from "bun:test";
import { bimiRecordName, isSafeBimiSvg, parseBimiRecords } from "./bimi";

describe("parseBimiRecords", () => {
  test("the l= tag of the one v=BIMI1 record", () => {
    expect(
      parseBimiRecords([
        "v=spf1 -all",
        "v=BIMI1; l=https://example.com/logo.svg; a=https://example.com/vmc.pem",
      ]),
    ).toEqual({ kind: "logo", url: "https://example.com/logo.svg" });
  });

  test("case and spacing of tags do not matter", () => {
    expect(parseBimiRecords(["V = bimi1 ;L= https://x.com/l.svg"])).toEqual({
      kind: "logo",
      url: "https://x.com/l.svg",
    });
  });

  test("no record, a declined logo, a non-https logo, two records: none", () => {
    expect(parseBimiRecords([])).toEqual({ kind: "none" });
    expect(parseBimiRecords(["v=BIMI1; l=; a="])).toEqual({ kind: "none" });
    expect(parseBimiRecords(["v=BIMI1; l=http://x.com/l.svg"])).toEqual({
      kind: "none",
    });
    expect(
      parseBimiRecords([
        "v=BIMI1; l=https://a.com/l.svg",
        "v=BIMI1; l=https://b.com/l.svg",
      ]),
    ).toEqual({ kind: "none" });
  });

  test("where the record lives", () => {
    expect(bimiRecordName("paypal.com")).toBe("default._bimi.paypal.com");
  });
});

describe("isSafeBimiSvg", () => {
  const ok = `<svg xmlns="http://www.w3.org/2000/svg" version="1.2" baseProfile="tiny-ps"><defs><linearGradient id="g"/></defs><rect fill="url(#g)" width="10" height="10"/><use href="#g"/></svg>`;

  test("a plain SVG Tiny PS logo is safe", () => {
    expect(isSafeBimiSvg(ok)).toBe(true);
  });

  test("script, handlers, foreign content and external references are refused", () => {
    for (const bad of [
      `<svg><script>alert(1)</script></svg>`,
      `<svg onload="alert(1)"></svg>`,
      `<svg><foreignObject><div/></foreignObject></svg>`,
      `<svg><a href="javascript:alert(1)"/></svg>`,
      `<svg><image href="https://evil.example/x.png"/></svg>`,
      `<svg><style>@import url(https://evil.example/x.css);</style></svg>`,
      `<svg><rect fill="url(https://evil.example/x)"/></svg>`,
      `<html>not an svg</html>`,
    ])
      expect(isSafeBimiSvg(bad)).toBe(false);
  });
});
