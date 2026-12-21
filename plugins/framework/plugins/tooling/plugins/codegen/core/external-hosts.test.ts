import { describe, expect, test } from "bun:test";
import {
  EXTERNAL_HOSTS_LIST,
  externalHostsOf,
  renderExternalHosts,
  type WebEntryFact,
} from "./external-hosts";

const catalogue = [
  {
    id: "maps-js",
    transport: "browser",
    hosts: ["maps.googleapis.com", "maps.gstatic.com"],
  },
  { id: "samples", transport: "http", hosts: ["cdn.example.com"] },
  { id: "models", transport: "download", hosts: ["models.example.com"] },
  { id: "wild", transport: "http", hosts: ["*.example.org"] },
].map((e) => JSON.stringify(e));

const declare = (
  plugin: string,
  service: unknown,
  reason: unknown = "why",
): WebEntryFact => ({
  list: EXTERNAL_HOSTS_LIST,
  plugin,
  json: JSON.stringify({ service, reason }),
});

const scope = new Set(["map.google", "sonata.piano", "other"]);

describe("externalHostsOf", () => {
  test("writes the catalogue's hosts of each scoped declaration, sorted", () => {
    const hosts = externalHostsOf(
      "host",
      [
        declare("map.google", {
          id: "maps-js",
          hosts: ["maps.googleapis.com", "maps.gstatic.com"],
          entry: {},
        }),
        declare("sonata.piano", {
          id: "samples",
          hosts: ["cdn.example.com"],
          provider: "x",
        }),
        declare("out.of.scope", { id: "samples", hosts: ["cdn.example.com"] }),
        { list: "some.other.list", plugin: "map.google", json: "{}" },
      ],
      catalogue,
      scope,
    );
    expect(hosts).toEqual([
      {
        host: "cdn.example.com",
        service: "samples",
        plugin: "sonata.piano",
        reason: "why",
      },
      {
        host: "maps.googleapis.com",
        service: "maps-js",
        plugin: "map.google",
        reason: "why",
      },
      {
        host: "maps.gstatic.com",
        service: "maps-js",
        plugin: "map.google",
        reason: "why",
      },
    ]);
    expect(renderExternalHosts(hosts)).toContain(
      '{ host: "cdn.example.com", service: "samples", plugin: "sonata.piano", reason: "why" },',
    );
  });

  test("refuses a service the catalogue does not list", () => {
    expect(() =>
      externalHostsOf(
        "host",
        [declare("other", { id: "nope", hosts: ["a.example.com"] })],
        catalogue,
        scope,
      ),
    ).toThrow(/no plugin lists in the external-service catalogue/);
  });

  test("refuses hosts the catalogue does not list for it (a copy of a spec)", () => {
    expect(() =>
      externalHostsOf(
        "host",
        [
          declare("other", {
            id: "samples",
            hosts: ["cdn.example.com", "evil.example.com"],
          }),
        ],
        catalogue,
        scope,
      ),
    ).toThrow(/never a copy/);
  });

  test("refuses a service the page cannot reach, and a wildcard host", () => {
    expect(() =>
      externalHostsOf(
        "host",
        [declare("other", { id: "models", hosts: ["models.example.com"] })],
        catalogue,
        scope,
      ),
    ).toThrow(/a download service/);
    expect(() =>
      externalHostsOf(
        "host",
        [declare("other", { id: "wild", hosts: ["*.example.org"] })],
        catalogue,
        scope,
      ),
    ).toThrow(/wildcard/);
  });

  test("refuses a declaration with no service or no reason", () => {
    expect(() =>
      externalHostsOf("host", [declare("other", "samples")], catalogue, scope),
    ).toThrow(/names no service/);
    expect(() =>
      externalHostsOf(
        "host",
        [declare("other", { id: "samples", hosts: ["cdn.example.com"] }, " ")],
        catalogue,
        scope,
      ),
    ).toThrow(/says why/);
  });
});
