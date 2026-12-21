import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  AssetPinMismatchError,
  cdnCacheControlFor,
  defineAssetMirrorSource,
  downloadPinnedFile,
  mirroredFileUrl,
  pinOf,
  verifyPinnedBytes,
  sha256OfBytes,
} from "./source";

const hex = (s: string) => createHash("sha256").update(s).digest("hex");
const base = "https://cdn.example.com/assets";
const from = "https://cdn.example.com/assets/a.ogg";
const bytes = (s: string) => new TextEncoder().encode(s);

describe("defineAssetMirrorSource", () => {
  test("keeps the pins", () => {
    const source = defineAssetMirrorSource({
      id: "m",
      files: { "a.ogg": hex("x") },
    });
    expect(pinOf(source, "a.ogg")).toBe(hex("x"));
    expect(pinOf(source, "b.ogg")).toBeUndefined();
    expect(pinOf(source, "toString")).toBeUndefined();
  });

  test("refuses a malformed pin, a deep or traversing name, and an empty set", () => {
    const make = (files: Record<string, string>) => () =>
      defineAssetMirrorSource({ id: "m", files });
    expect(make({ "a.ogg": "abc" })).toThrow("not a lowercase hex sha256");
    expect(make({ "a.ogg": hex("x").toUpperCase() })).toThrow("sha256");
    expect(make({ "a/b/c.ogg": hex("x") })).toThrow("one directory deep");
    expect(make({ "../a.ogg": hex("x") })).toThrow("one directory deep");
    expect(make({})).toThrow("at least one file");
  });
});

describe("verifyPinnedBytes", () => {
  const source = defineAssetMirrorSource({
    id: "m",
    files: { "a.ogg": hex("the reviewed bytes"), "PP C#1.ogg": hex("sharp") },
  });

  test("the pinned bytes pass", async () => {
    await verifyPinnedBytes(source, "a.ogg", bytes("the reviewed bytes"), from);
    await verifyPinnedBytes(source, "PP C#1.ogg", bytes("sharp"), from);
  });

  test("a file replaced under its name is refused", async () => {
    await expect(
      verifyPinnedBytes(source, "a.ogg", bytes("replaced upstream"), from),
    ).rejects.toThrow(AssetPinMismatchError);
  });

  test("an unpinned name is refused", async () => {
    await expect(
      verifyPinnedBytes(source, "other.ogg", bytes("x"), from),
    ).rejects.toThrow("not pinned");
  });

  test("the remote URL encodes each segment", () => {
    const remote = { source, remoteBaseUrl: base };
    expect(mirroredFileUrl(remote, "PP C#1.ogg")).toBe(
      "https://cdn.example.com/assets/PP%20C%231.ogg",
    );
    expect(mirroredFileUrl(remote, "en/data.json")).toBe(
      "https://cdn.example.com/assets/en/data.json",
    );
  });

  test("a download is sent to the mirror's URL and checked against its pin", async () => {
    const remote = { source, remoteBaseUrl: base };
    const sent: string[] = [];
    const send = (body: string) => async (request: Request) => {
      sent.push(request.url);
      return new Response(body);
    };
    expect(
      new TextDecoder().decode(
        await downloadPinnedFile(remote, "PP C#1.ogg", send("sharp")),
      ),
    ).toBe("sharp");
    expect(sent).toEqual(["https://cdn.example.com/assets/PP%20C%231.ogg"]);
    await expect(
      downloadPinnedFile(remote, "a.ogg", send("replaced upstream")),
    ).rejects.toThrow(AssetPinMismatchError);
    await expect(
      downloadPinnedFile(
        remote,
        "a.ogg",
        async () => new Response("gone", { status: 404 }),
      ),
    ).rejects.toThrow("upstream 404");
  });

  test("sha256OfBytes is the hex digest node:crypto gives", async () => {
    expect(await sha256OfBytes(bytes("abc"))).toBe(hex("abc"));
  });
});

describe("cdnCacheControlFor", () => {
  const make = (videoAtCdn?: "stored" | "not-stored") =>
    defineAssetMirrorSource({
      id: "m",
      files: { "a.mp4": hex("x") },
      ...(videoAtCdn ? { videoAtCdn } : {}),
    });

  test("a video is not stored at a CDN unless its source opts in", () => {
    expect(make().videoAtCdn).toBe("not-stored");
    expect(cdnCacheControlFor(make(), "video/mp4")).toBe("no-store");
    expect(cdnCacheControlFor(make("not-stored"), "video/webm")).toBe(
      "no-store",
    );
    expect(cdnCacheControlFor(make("stored"), "video/mp4")).toBeNull();
  });

  test("anything but video carries no CDN instruction", () => {
    for (const type of ["audio/ogg", "image/jpeg", "application/json"]) {
      expect(cdnCacheControlFor(make(), type)).toBeNull();
    }
  });
});
