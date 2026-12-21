import { describe, expect, test } from "bun:test";
import { parseMx, parseTxt } from "./doh";

describe("DNS over HTTPS answers", () => {
  test("an MX record", () => {
    expect(parseMx("10 route1.mx.cloudflare.net.")).toEqual({
      priority: 10,
      exchange: "route1.mx.cloudflare.net.",
    });
  });
  test("a malformed MX throws", () => {
    expect(() => parseMx("route1")).toThrow();
  });
  test("a TXT record split in quoted chunks", () => {
    expect(parseTxt('"v=spf1 include:_spf.mx." "cloudflare.net ~all"')).toEqual(
      ["v=spf1 include:_spf.mx.", "cloudflare.net ~all"],
    );
  });
  test("escaped quotes inside a chunk", () => {
    expect(parseTxt('"a \\"b\\" c"')).toEqual(['a "b" c']);
  });
});
