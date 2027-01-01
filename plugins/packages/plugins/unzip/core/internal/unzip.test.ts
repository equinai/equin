import { describe, expect, test } from "bun:test";
import { crc32, deflateRawSync } from "node:zlib";
import { isZip, readZip, ZipReadError } from "./unzip";

interface File {
  name: string;
  text: string;
  /** Left uncompressed. */
  stored?: boolean;
  /** Written as a stream: no sizes in the local header. */
  streamed?: boolean;
  flags?: number;
  method?: number;
  crc?: number;
}

/** A zip of `files`, written by hand so each header field can be set. */
function zip(files: File[], comment = ""): Uint8Array {
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let at = 0;
  for (const f of files) {
    const data = Buffer.from(f.text);
    const packed = f.stored ? data : deflateRawSync(data);
    const name = Buffer.from(f.name);
    const fields = Buffer.alloc(22);
    fields.writeUInt16LE(f.flags ?? (f.streamed ? 8 : 0), 0);
    fields.writeUInt16LE(f.method ?? (f.stored ? 0 : 8), 2);
    fields.writeUInt32LE(f.crc ?? crc32(data), 8);
    fields.writeUInt32LE(packed.length, 12);
    fields.writeUInt32LE(data.length, 16);
    fields.writeUInt16LE(name.length, 20);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    fields.copy(local, 6);
    if (f.streamed) local.fill(0, 14, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    fields.copy(central, 8);
    central.writeUInt32LE(at, 42);
    parts.push(local, name, packed);
    directory.push(central, name);
    at += local.length + name.length + packed.length;
  }
  const dir = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(at, 16);
  end.writeUInt16LE(comment.length, 20);
  return new Uint8Array(
    Buffer.concat([...parts, dir, end, Buffer.from(comment)]),
  );
}

const text = async (bytes: Uint8Array, name: string) =>
  new TextDecoder().decode(await readZip(bytes).read(name));

const LONG = "a score, ".repeat(50_000);

describe("readZip", () => {
  test("lists files without folders, and reads stored and deflated ones", async () => {
    const bytes = zip([
      { name: "META-INF/", text: "", stored: true },
      { name: "a.xml", text: LONG },
      { name: "b.xml", text: "stored", stored: true },
    ]);
    expect(isZip(bytes)).toBe(true);
    expect(readZip(bytes).names).toEqual(["a.xml", "b.xml"]);
    expect(await text(bytes, "a.xml")).toBe(LONG);
    expect(await text(bytes, "b.xml")).toBe("stored");
  });

  test("reads a streamed entry, and an archive with a comment", async () => {
    const bytes = zip([{ name: "a", text: LONG, streamed: true }], "hello");
    expect(await text(bytes, "a")).toBe(LONG);
  });

  test("reads an archive that is a view into a larger buffer", async () => {
    const bytes = zip([{ name: "a", text: "x" }]);
    const big = new Uint8Array(bytes.length + 20);
    big.set(bytes, 7);
    expect(await text(big.subarray(7, 7 + bytes.length), "a")).toBe("x");
  });

  test("refuses what is not a whole zip", () => {
    const bytes = zip([{ name: "a", text: LONG }]);
    expect(isZip(new TextEncoder().encode("<?xml?>"))).toBe(false);
    expect(() => readZip(new Uint8Array())).toThrow(ZipReadError);
    expect(() => readZip(bytes.subarray(0, bytes.length - 30))).toThrow(
      ZipReadError,
    );
  });

  test.each([
    ["password-protected", { flags: 1 }],
    ["not supported", { method: 12 }],
    ["damaged", { crc: 1 }],
  ])("refuses a file that is %s", async (message, file) => {
    const bytes = zip([{ name: "a", text: "x", ...file }]);
    await expect(readZip(bytes).read("a")).rejects.toThrow(message);
  });

  test("stops at the size bound, and names a missing file", async () => {
    const archive = readZip(zip([{ name: "a", text: LONG }]));
    await expect(archive.read("a", { maxBytes: 1000 })).rejects.toThrow(
      "larger than 1000 bytes",
    );
    await expect(archive.read("b")).rejects.toThrow('holds no "b"');
  });
});
