import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  adoptClusterPointer,
  resolveClusterDir,
  writeClusterPointer,
} from "./cluster-dir";

let pgDir: string;
beforeEach(() => {
  pgDir = mkdtempSync(join(tmpdir(), "cluster-dir-"));
});
afterEach(() => {
  rmSync(pgDir, { recursive: true, force: true });
});

function cluster(major: number, versionText = `${major}\n`): string {
  const dir = join(pgDir, `data-pg${major}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "PG_VERSION"), versionText);
  return dir;
}

const noPointer = () =>
  expect(() => lstatSync(join(pgDir, "current"))).toThrow();

describe("resolveClusterDir", () => {
  test("no postgres dir, or nothing in it: none", async () => {
    expect(await resolveClusterDir(join(pgDir, "absent"))).toEqual({
      kind: "none",
    });
    expect(await resolveClusterDir(pgDir)).toEqual({ kind: "none" });
  });

  test("a partial data dir (no PG_VERSION) is no cluster", async () => {
    mkdirSync(join(pgDir, "data-pg18"));
    expect(await resolveClusterDir(pgDir)).toEqual({ kind: "none" });
  });

  test("no pointer, one cluster: that one, not yet pointed at", async () => {
    const dir = cluster(18);
    expect(await resolveClusterDir(pgDir)).toEqual({
      kind: "cluster",
      dataDir: dir,
      major: 18,
      pointer: false,
    });
    // Resolving never writes.
    noPointer();
  });

  test("no pointer, two clusters: loud", async () => {
    cluster(18);
    cluster(19);
    await expect(resolveClusterDir(pgDir)).rejects.toThrow(
      /no .*current says which/,
    );
  });

  test("the pointer decides between two clusters", async () => {
    cluster(18);
    const dir19 = cluster(19);
    symlinkSync("data-pg19", join(pgDir, "current"));
    expect(await resolveClusterDir(pgDir)).toEqual({
      kind: "cluster",
      dataDir: dir19,
      major: 19,
      pointer: true,
    });
  });

  test("a pointer at a dir holding no cluster: loud, never none", async () => {
    mkdirSync(join(pgDir, "data-pg18"));
    symlinkSync("data-pg18", join(pgDir, "current"));
    await expect(resolveClusterDir(pgDir)).rejects.toThrow(/holds no cluster/);
  });

  test("a pointer that is not a symlink: loud", async () => {
    cluster(18);
    mkdirSync(join(pgDir, "current"));
    await expect(resolveClusterDir(pgDir)).rejects.toThrow(/not a symlink/);
  });

  test("a pointer that names no data-pg<N>: loud", async () => {
    cluster(18);
    symlinkSync("elsewhere", join(pgDir, "current"));
    await expect(resolveClusterDir(pgDir)).rejects.toThrow(/not a data-pg<N>/);
  });

  test("a dir whose PG_VERSION disagrees with its name: loud", async () => {
    cluster(18, "17\n");
    symlinkSync("data-pg18", join(pgDir, "current"));
    await expect(resolveClusterDir(pgDir)).rejects.toThrow(/its name says 18/);
  });
});

describe("adoptClusterPointer", () => {
  test("writes a relative pointer to the only cluster", async () => {
    const dir = cluster(18);
    expect(await adoptClusterPointer(pgDir)).toEqual({
      cluster: { kind: "cluster", dataDir: dir, major: 18, pointer: true },
      adopted: true,
    });
    expect(readlinkSync(join(pgDir, "current"))).toBe("data-pg18");
    // A second pass finds it written.
    expect((await adoptClusterPointer(pgDir)).adopted).toBe(false);
  });

  test("none stays none, and writes nothing", async () => {
    expect(await adoptClusterPointer(pgDir)).toEqual({
      cluster: { kind: "none" },
      adopted: false,
    });
    noPointer();
  });
});

describe("writeClusterPointer", () => {
  test("swaps the pointer, leaving no temp link", async () => {
    cluster(18);
    const dir19 = cluster(19);
    await writeClusterPointer(pgDir, join(pgDir, "data-pg18"));
    await writeClusterPointer(pgDir, dir19);
    expect(readlinkSync(join(pgDir, "current"))).toBe("data-pg19");
    expect(() =>
      lstatSync(join(pgDir, `current.${process.pid}.tmp`)),
    ).toThrow();
  });

  test("refuses a dir that is not a data-pg<N> directly under it", async () => {
    await expect(
      writeClusterPointer(pgDir, join(pgDir, "x")),
    ).rejects.toThrow();
    await expect(
      writeClusterPointer(pgDir, join(pgDir, "a", "data-pg18")),
    ).rejects.toThrow();
  });
});
