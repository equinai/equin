import { afterAll, expect, test } from "bun:test";
import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findFolder } from "./resolve";

const home = await realpath(await mkdtemp(join(tmpdir(), "folder-write-")));
afterAll(() => rm(home, { recursive: true, force: true }));
await mkdir(join(home, "Downloads"));
await mkdir(join(home, ".ssh"));
await writeFile(join(home, "note.txt"), "x");
await symlink(join(home, ".ssh"), join(home, "innocent"));

const found = (typed: string) => findFolder(typed, home, []);

test("~ and a trailing slash are the folder itself; one not made yet is by its nearest parent", async () => {
  for (const [typed, path] of [
    ["~", home],
    ["~/Downloads/", join(home, "Downloads")],
    ["~/Downloads/../Downloads/new/deep", join(home, "Downloads/new/deep")],
  ] as const)
    expect(await found(typed)).toMatchObject({ kind: "folder", path });
});

test("a link is judged as what it leads to, a folder below it included", async () => {
  expect(await found("~/innocent/x")).toEqual({
    kind: "folder",
    path: join(home, ".ssh/x"),
    verdict: { kind: "askable", level: "signed" },
  });
});

test("a relative path, a file and a path below a file are refused", async () => {
  for (const typed of ["Downloads", "~/note.txt", "~/note.txt/x"])
    expect((await found(typed)).kind).toBe("refused");
});

test("a signed folder that is a link takes Touch ID, by its real name too", async () => {
  const linked = await realpath(await mkdtemp(join(tmpdir(), "folder-write-")));
  await mkdir(join(linked, "dots/ssh"), { recursive: true });
  await symlink(join(linked, "dots/ssh"), join(linked, ".ssh"));
  try {
    for (const typed of ["~/.ssh", "~/dots/ssh/new"])
      expect(await findFolder(typed, linked, [])).toMatchObject({
        verdict: { level: "signed" },
      });
    // The home itself a link.
    const alias = `${linked}-alias`;
    await symlink(linked, alias);
    try {
      for (const typed of ["~", "~/.ssh"])
        expect(await findFolder(typed, alias, [])).toMatchObject({
          verdict: { level: "signed" },
        });
    } finally {
      await rm(alias);
    }
  } finally {
    await rm(linked, { recursive: true, force: true });
  }
});

test("a link to nothing is refused: the user could not see where it leads", async () => {
  await symlink(join(home, "gone"), join(home, "dangling"));
  for (const typed of ["~/dangling", "~/dangling/x"])
    expect((await found(typed)).kind).toBe("refused");
});
