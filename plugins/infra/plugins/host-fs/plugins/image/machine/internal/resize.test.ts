import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { makeResizedHandler } from "./resize";
import { sizeOf } from "./size-of";
import {
  asAppPath,
  asUserPath,
  type AppPath,
  joinAppPath,
} from "@plugins/infra/plugins/host-fs/plugins/user-path/core";

let root: AppPath;
let cache: AppPath;
const handle = makeResizedHandler(() => cache);

/** A PNG of `width`×`height` filled with one RGBA colour, written by hand. */
function solidPng(
  width: number,
  height: number,
  rgba: [number, number, number, number],
): Uint8Array {
  const chunk = (type: string, data: Uint8Array) => {
    const body = new Uint8Array([...new TextEncoder().encode(type), ...data]);
    const out = new DataView(new ArrayBuffer(body.length + 8));
    out.setUint32(0, data.length);
    new Uint8Array(out.buffer).set(body, 4);
    out.setUint32(body.length + 4, Bun.hash.crc32(body));
    return new Uint8Array(out.buffer);
  };
  const ihdr = new DataView(new ArrayBuffer(13));
  ihdr.setUint32(0, width);
  ihdr.setUint32(4, height);
  ihdr.setUint8(8, 8); // bit depth
  ihdr.setUint8(9, 6); // RGBA
  const row = [0, ...Array.from({ length: width }, () => rgba).flat()];
  const raw = new Uint8Array(Array.from({ length: height }, () => row).flat());
  return new Uint8Array([
    ...[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    ...chunk("IHDR", new Uint8Array(ihdr.buffer)),
    ...chunk("IDAT", deflateSync(raw)),
    ...chunk("IEND", new Uint8Array()),
  ]);
}

/**
 * A 400×200 JPEG whose EXIF says "turn a quarter" (shown 200×400): an APP1
 * segment holding one IFD entry, Orientation = 6, put right after the SOI.
 */
async function turnedJpeg(): Promise<Uint8Array> {
  const jpeg = await new Bun.Image(solidPng(400, 200, [204, 51, 51, 255]))
    .jpeg()
    .bytes();
  // prettier-ignore
  const tiff = [
    0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8, // big-endian TIFF header, IFD at 8
    0, 1, // one entry
    0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, // Orientation, SHORT, 1, 6
    0, 0, 0, 0, // no next IFD
  ];
  const body = [...new TextEncoder().encode("Exif\0\0"), ...tiff];
  const len = body.length + 2;
  const app1 = [0xff, 0xe1, len >> 8, len & 0xff, ...body];
  return new Uint8Array([...jpeg.subarray(0, 2), ...app1, ...jpeg.subarray(2)]);
}

const size = async (res: Response) => {
  const { width, height } = await new Bun.Image(await res.bytes()).metadata();
  return [width, height];
};

function get(path: string, edge: number | string, v = "x") {
  const q = new URLSearchParams({ path, edge: String(edge), v });
  return handle(
    new Request(`http://localhost/api/files/computer/image/resized?${q}`),
  );
}

beforeAll(async () => {
  root = asAppPath(mkdtempSync(join(tmpdir(), "host-fs-image-")));
  cache = joinAppPath(root, ".cache");
  writeFileSync(joinAppPath(root, "turned.jpg"), await turnedJpeg());
  writeFileSync(
    joinAppPath(root, "alpha.png"),
    solidPng(50, 50, [0, 0, 0, 128]),
  );
  writeFileSync(joinAppPath(root, "garbage.jpg"), "not an image");
  writeFileSync(joinAppPath(root, "notes.txt"), "hello");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("resized", () => {
  test("rotates upright and shrinks to the edge", async () => {
    const res = await get(joinAppPath(root, "turned.jpg"), 160);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(await size(res)).toEqual([80, 160]);
  });

  test("never enlarges", async () => {
    const res = await get(joinAppPath(root, "turned.jpg"), 2560);
    expect(await size(res)).toEqual([200, 400]);
  });

  test("keeps transparency as WebP", async () => {
    const res = await get(joinAppPath(root, "alpha.png"), 160);
    expect(res.headers.get("content-type")).toBe("image/webp");
    expect(await size(res)).toEqual([50, 50]);
  });

  test("a second request is a cache hit; a new version is a new copy", async () => {
    const path = joinAppPath(root, "turned.jpg");
    await get(path, 320);
    const before = readdirSync(cache).length;
    await get(path, 320);
    expect(readdirSync(cache).length).toBe(before);
    utimesSync(path, new Date(), new Date(Date.now() + 5000));
    await get(path, 320);
    expect(readdirSync(cache).length).toBe(before + 1);
  });

  test("immutable only for the version the URL names", async () => {
    const path = joinAppPath(root, "alpha.png");
    const stale = await get(path, 160, "0-0");
    expect(stale.headers.get("cache-control")).toBe("no-cache");
    const file = Bun.file(path);
    const { mtimeMs } = await file.stat();
    const fresh = await get(path, 160, `${mtimeMs}-${file.size}`);
    expect(fresh.headers.get("cache-control")).toContain("immutable");
  });

  test("failures are statuses", async () => {
    expect((await get(joinAppPath(root, "garbage.jpg"), 160)).status).toBe(415);
    expect((await get(joinAppPath(root, "nope.jpg"), 160)).status).toBe(404);
    expect((await get(root, 160)).status).toBe(400);
    expect((await get(joinAppPath(root, "turned.jpg"), 100)).status).toBe(400);
    expect((await get("relative.jpg", 160)).status).toBe(400);
  });
});

describe("sizes", () => {
  test("upright sizes, read from the headers", async () => {
    expect(await sizeOf(asUserPath(joinAppPath(root, "alpha.png")))).toEqual({
      kind: "known",
      width: 50,
      height: 50,
    });
    expect(await sizeOf(asUserPath(joinAppPath(root, "garbage.jpg")))).toEqual({
      kind: "unreadable",
    });
    expect(await sizeOf(asUserPath(joinAppPath(root, "turned.jpg")))).toEqual({
      kind: "known",
      width: 200,
      height: 400,
    });
  });

  test("a missing file has no size", async () => {
    expect(await sizeOf(asUserPath(joinAppPath(root, "nope.jpg")))).toBeNull();
  });
});
