import { describe, expect, test } from "bun:test";
import { catalogueHosts, undeclaredHosts } from "./hosts";

const GENERATED = `export const serverListEntries = {
  "external-services": [
    { node: "a", entry: {"id":"x","hosts":["api.x.com","*.cdn.x.com"],"consoleUrl":"https://x.com/billing","transport":"http"} },
    { node: "b", entry: {"id":"y","hosts":["files.y.org"],"consoleUrl":"https://y.org/","transport":"download"} },
  ],
  "other": [
  ],
};`;

describe("billing:no-undeclared-host", () => {
  const known = catalogueHosts(GENERATED);

  test("a fixture calling an undeclared host fails; declaring it passes", () => {
    expect(
      undeclaredHosts('fetch("https://api.example.dev/v1")', known),
    ).toEqual(["api.example.dev"]);
    expect(
      undeclaredHosts(
        'fetch("https://api.example.dev/v1")',
        catalogueHosts(GENERATED.replace('"api.x.com"', '"api.example.dev"')),
      ),
    ).toEqual([]);
  });

  test("declared hosts, subdomain patterns and console links pass", () => {
    expect(undeclaredHosts('"https://api.x.com/a"', known)).toEqual([]);
    expect(undeclaredHosts('"https://img.cdn.x.com/a.png"', known)).toEqual([]);
    expect(undeclaredHosts('"https://x.com/billing"', known)).toEqual([]);
  });

  test("a download service's hosts are no call a backend may make", () => {
    expect(
      undeclaredHosts('fetch("https://files.y.org/a.bin")', known),
    ).toEqual(["files.y.org"]);
  });

  test("local and reserved hosts are never third parties", () => {
    expect(
      undeclaredHosts(
        '"http://localhost:3000" "http://equin.localhost" "https://a.example.com" "http://127.0.0.1"',
        known,
      ),
    ).toEqual([]);
  });

  test("a catalogue missing from the build is loud", () => {
    expect(() => catalogueHosts("export const x = {};")).toThrow();
  });
});
