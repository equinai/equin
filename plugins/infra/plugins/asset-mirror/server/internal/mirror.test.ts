import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { defineAssetMirrorSource } from "../../core";
import { defineExternalService } from "@plugins/integrations/plugins/billing/server";
import { defineAssetMirror, downloadMirroredFile } from "./mirror";
import { defineAssetMirrorPrewarm } from "./prewarm";

const hex = (s: string) => createHash("sha256").update(s).digest("hex");

function service<const H extends string>(
  hosts: readonly [H, ...H[]],
  sent: string[] = [],
  body = "a",
) {
  return defineExternalService(
    {
      id: "svc",
      provider: "example",
      account: "anonymous",
      hosts,
      consoleUrl: "https://example.com",
      cost: { free: "a test" },
      limits: { none: "a test" },
    },
    {
      fetch: async (request) => {
        sent.push(request.url);
        return new Response(body);
      },
      catalogue: () => ["svc"],
    },
  );
}

const source = defineAssetMirrorSource({
  id: "m",
  files: { "a.ogg": hex("a"), "b.ogg": hex("b") },
});

describe("defineAssetMirror", () => {
  test("a remote on a declared host, its trailing slash dropped", () => {
    const mirror = defineAssetMirror({
      source,
      service: service(["cdn.example.com"]),
      remoteBaseUrl: "https://cdn.example.com/assets/",
    });
    expect(mirror.remoteBaseUrl).toBe("https://cdn.example.com/assets");
  });

  test("a host the service does not declare has no spelling, and a cast past it throws", () => {
    expect(() =>
      defineAssetMirror({
        source,
        service: service(["cdn.example.com"]),
        // @ts-expect-error — not one of the service's hosts
        remoteBaseUrl: "https://other.example.org/assets",
      }),
    ).toThrow("not an https URL on a host service svc declares");
    expect(() =>
      defineAssetMirror({
        source,
        service: service(["cdn.example.com"]),
        // @ts-expect-error — https only
        remoteBaseUrl: "http://cdn.example.com/assets",
      }),
    ).toThrow("not an https URL");
    expect(() =>
      defineAssetMirror({
        source,
        service: service(["cdn.example.com"]),
        remoteBaseUrl: "https://cdn.example.com.evil.org/x" as never,
      }),
    ).toThrow("declares");
    expect(() =>
      defineAssetMirror({
        source,
        service: service(["*.example.com"]),
        // @ts-expect-error — a wildcard host is no host to name
        remoteBaseUrl: "https://files.example.com",
      }),
    ).toThrow("declares exactly");
  });

  test("only a declared service's client stands for a service", () => {
    expect(() =>
      defineAssetMirror({
        source,
        // @ts-expect-error — a look-alike object is not a billing client
        service: {
          id: "x",
          hosts: ["evil.org"],
          fetch: async () => new Response(""),
        },
        remoteBaseUrl: "https://evil.org/x",
      }),
    ).not.toThrow();
  });

  test("a cache miss downloads through the service's client", async () => {
    const sent: string[] = [];
    const mirror = defineAssetMirror({
      source,
      service: service(["cdn.example.com"], sent, "a"),
      remoteBaseUrl: "https://cdn.example.com/assets",
    });
    const bytes = await downloadMirroredFile(mirror, "a.ogg");
    expect(new TextDecoder().decode(bytes)).toBe("a");
    expect(sent).toEqual(["https://cdn.example.com/assets/a.ogg"]);
  });
});

describe("defineAssetMirrorPrewarm", () => {
  const mirror = defineAssetMirror({
    source,
    service: service(["cdn.example.com"]),
    remoteBaseUrl: "https://cdn.example.com/assets",
  });

  test("every pinned file by default, or the named subset with its pins", () => {
    expect(defineAssetMirrorPrewarm({ mirror }).files).toEqual(source.files);
    expect(defineAssetMirrorPrewarm({ mirror }).mirror).toBe(mirror);
    expect(
      defineAssetMirrorPrewarm({ mirror, files: ["b.ogg"] }).files,
    ).toEqual({ "b.ogg": hex("b") });
  });

  test("a name the mirror does not pin throws", () => {
    expect(() =>
      defineAssetMirrorPrewarm({
        mirror: mirror as typeof mirror & {
          source: { files: Record<"c.ogg", string> };
        },
        files: ["c.ogg" as "a.ogg"],
      }),
    ).toThrow("does not pin");
  });
});
