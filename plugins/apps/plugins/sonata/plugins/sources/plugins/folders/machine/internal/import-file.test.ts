import { describe, expect, test } from "bun:test";
import {
  formatsByExtension,
  type SongFileFormat,
  type SongFileRead,
} from "../../server/internal/formats";
import type { SongFileRow } from "../../server/internal/store";
import { songFileExtensions } from "../../core";
import { importFile, type ImportStore } from "./import-file";

// A library held in memory: songs by id with their content, files by song, and
// a format whose files hold their own content ("bad…" is unreadable).
function library(start: { content: string; file?: string; missing?: true }[]) {
  const songs = new Map(start.map((s, i) => [`s${i + 1}`, s.content]));
  const files = new Map<string, SongFileRow>();
  start.forEach((s, i) => {
    const songId = `s${i + 1}`;
    if (s.file !== undefined)
      files.set(songId, {
        songId,
        sourcePath: s.file,
        sourceMissing: s.missing ?? false,
      });
  });
  const refused = new Map<string, string>();
  const store: ImportStore = {
    byPath: async (path) =>
      [...files.values()].find((f) => f.sourcePath === path) ?? null,
    ofSong: async (songId) => files.get(songId) ?? null,
    link: async (songId, sourcePath) => {
      files.set(songId, { songId, sourcePath, sourceMissing: false });
    },
    refuse: async ({ path, reason }) => {
      refused.set(path, reason);
    },
    clearRefusals: async (paths) => {
      for (const path of paths) refused.delete(path);
    },
  };
  const format: SongFileFormat = {
    extensions: songFileExtensions(import.meta, [".song"]),
    read: async (bytes): Promise<SongFileRead> => {
      const content = new TextDecoder().decode(bytes);
      if (content.startsWith("bad")) return { ok: false, reason: content };
      return {
        ok: true,
        sameContent: async () =>
          [...songs].find(([, c]) => c === content)?.[0] ?? null,
        save: async (songId) => {
          const id = songId ?? `s${songs.size + 1}`;
          songs.set(id, content);
          return id;
        },
      };
    },
  };
  const put = (path: string, content: string, settled = true) =>
    importFile({
      path,
      bytes: new TextEncoder().encode(content),
      format,
      store,
      settled: async () => settled,
    });
  const pathOf = (songId: string) => files.get(songId)?.sourcePath;
  return { songs, files, refused, put, pathOf };
}

describe("importFile", () => {
  test("a new file is a new song", async () => {
    const lib = library([]);
    await lib.put("/a.song", "one");
    expect([...lib.songs]).toEqual([["s1", "one"]]);
    expect(lib.pathOf("s1")).toBe("/a.song");
  });

  test("an edited file replaces its song's content", async () => {
    const lib = library([{ content: "one", file: "/a.song" }]);
    await lib.put("/a.song", "two");
    expect([...lib.songs]).toEqual([["s1", "two"]]);
  });

  test("a moved file and a song imported by hand take the new path", async () => {
    const lib = library([
      { content: "moved", file: "/old.song", missing: true },
      { content: "by hand" },
    ]);
    await lib.put("/new.song", "moved");
    await lib.put("/hand.song", "by hand");
    expect(lib.songs.size).toBe(2);
    expect(lib.files.get("s1")).toMatchObject({
      sourcePath: "/new.song",
      sourceMissing: false,
    });
    expect(lib.pathOf("s2")).toBe("/hand.song");
  });

  test("a second copy on disk changes nothing", async () => {
    const lib = library([{ content: "one", file: "/a.song" }]);
    await lib.put("/copy.song", "one");
    expect(lib.songs.size).toBe(1);
    expect(lib.pathOf("s1")).toBe("/a.song");
  });

  test("a refused file is recorded, and forgotten once it reads", async () => {
    const lib = library([]);
    await lib.put("/a.song", "bad header");
    expect([...lib.refused]).toEqual([["/a.song", "bad header"]]);
    expect(lib.songs.size).toBe(0);
    await lib.put("/a.song", "good");
    expect(lib.refused.size).toBe(0);
    expect(lib.pathOf("s1")).toBe("/a.song");
  });

  test("a file refused mid-write is not recorded", async () => {
    const lib = library([{ content: "one", file: "/a.song" }]);
    await lib.put("/a.song", "bad half", false);
    expect(lib.refused.size).toBe(0);
    expect(lib.songs.get("s1")).toBe("one");
  });
});

test("two formats taking one extension throw", () => {
  const format = (...extensions: string[]): SongFileFormat => ({
    extensions: songFileExtensions(import.meta, extensions),
    read: async () => ({ ok: false, reason: "" }),
  });
  expect(formatsByExtension([format(".a", ".b"), format(".c")]).size).toBe(3);
  expect(() => formatsByExtension([format(".a"), format(".a")])).toThrow(
    'two formats take ".a" files',
  );
  expect(() => songFileExtensions(import.meta, ["MID"])).toThrow();
});
