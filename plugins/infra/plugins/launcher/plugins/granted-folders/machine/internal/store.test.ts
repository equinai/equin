import { afterAll, describe, expect, test } from "bun:test";
import {
  mkdtemp,
  readdir,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NO_FOLDER_GRANTS } from "../../core";
import {
  changeRecord,
  FolderGrantsUnreadable,
  readRecord,
  stillThatFolder,
} from "./store";

const dir = await mkdtemp(join(tmpdir(), "granted-folders-"));
afterAll(() => rm(dir, { recursive: true, force: true }));

const window = (grantId: string, expiresAt: string) => ({
  grantId,
  path: `/x/${grantId}`,
  conversationId: "conv-1",
  expiresAt,
});

describe("the record file", () => {
  test("none yet is none granted", async () => {
    expect(await readRecord(join(dir, "none.json"))).toEqual(NO_FOLDER_GRANTS);
  });

  test("changes land whole, in order, private to the account, with no staging file left", async () => {
    const path = join(dir, "own", "a.json");
    await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        changeRecord(path, (r) => ({
          ...r,
          windows: [
            ...r.windows,
            window(String(i), "2999-01-01T00:00:00.000Z"),
          ],
        })),
      ),
    );
    expect((await readRecord(path)).windows.map((w) => w.grantId)).toEqual(
      Array.from({ length: 10 }, (_, i) => String(i)),
    );
    expect(await readdir(join(dir, "own"))).toEqual(["a.json"]);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect((await stat(join(dir, "own"))).mode & 0o777).toBe(0o700);
  });

  test("a window past its end goes with the next change", async () => {
    const path = join(dir, "b.json");
    await changeRecord(path, () => ({
      always: [],
      windows: [
        window("old", "2020-01-01T00:00:00.000Z"),
        window("new", "2999-01-01T00:00:00.000Z"),
      ],
    }));
    expect((await readRecord(path)).windows.map((w) => w.grantId)).toEqual([
      "new",
    ]);
  });

  test("a record that does not read is refused, never taken for an empty one", async () => {
    for (const [name, text] of [
      ["torn.json", '{"always": ['],
      ["other.json", '{"always": [{"path": "relative"}], "windows": []}'],
    ] as const) {
      const path = join(dir, name);
      await writeFile(path, text);
      await expect(readRecord(path)).rejects.toThrow(FolderGrantsUnreadable);
      await expect(changeRecord(path, (r) => r)).rejects.toThrow(
        FolderGrantsUnreadable,
      );
    }
  });
});

describe("a granted folder on disk", () => {
  test("one replaced by a link, below one, or below a file is not that folder; a deleted one is", async () => {
    const root = await realpath(dir);
    await writeFile(join(root, "file"), "x");
    await symlink(tmpdir(), join(root, "link"));
    expect(await stillThatFolder(join(root, "gone/deep"))).toBe(true);
    for (const path of ["link", "link/deep", "file/deep"])
      expect(await stillThatFolder(join(root, path))).toBe(false);
  });
});
