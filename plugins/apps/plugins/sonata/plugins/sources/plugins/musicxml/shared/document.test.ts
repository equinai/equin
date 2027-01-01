import { describe, expect, test } from "bun:test";
import { crc32 } from "node:zlib";
import { readMusicXmlFile } from "./document";
import { MusicXmlParseError } from "./parse";

/** A zip of uncompressed files. */
function zip(files: Record<string, string>): Uint8Array {
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let at = 0;
  for (const [path, text] of Object.entries(files)) {
    const data = Buffer.from(text);
    const name = Buffer.from(path);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    local.copy(central, 8, 6, 30);
    central.writeUInt32LE(at, 42);
    parts.push(local, name, data);
    directory.push(central, name);
    at += 30 + name.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(directory.length / 2, 10);
  end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...parts, ...directory, end]));
}

const container = (path: string) =>
  `<?xml version="1.0"?><container><rootfiles><rootfile full-path="${path}"/><rootfile full-path="score.pdf"/></rootfiles></container>`;

describe("readMusicXmlFile", () => {
  test("a plain document is itself", async () => {
    const xml = "<score-partwise>é</score-partwise>";
    expect(await readMusicXmlFile(new TextEncoder().encode(xml))).toBe(xml);
  });

  test("a compressed one is the score its container names", async () => {
    const bytes = zip({
      "other.xml": "no",
      "META-INF/container.xml": container("music/score.xml"),
      "music/score.xml": "yes",
    });
    expect(await readMusicXmlFile(bytes)).toBe("yes");
  });

  test.each([
    ["no container", { "score.xml": "x" }],
    [
      "a container naming no score",
      { "META-INF/container.xml": "<container/>" },
    ],
    [
      "a container naming a file that is not there",
      { "META-INF/container.xml": container("gone.xml") },
    ],
  ])("refuses an archive with %s", async (_, files) => {
    await expect(readMusicXmlFile(zip(files))).rejects.toThrow(
      MusicXmlParseError,
    );
  });
});
