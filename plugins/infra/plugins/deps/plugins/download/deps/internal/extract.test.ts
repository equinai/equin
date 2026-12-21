import { expect, test } from "bun:test";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  readdirSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractArchive } from "./extract";

const exe = { data: "#!/bin/sh\necho hi\n", mode: 0o755 };

function scratch(): string {
  return mkdtempSync(join(tmpdir(), "extract-archive-"));
}

test("a zip member keeps its exec bit, and a glob picks members", async () => {
  const dir = scratch();
  const zip = join(dir, "a.zip");
  await Bun.Archive.write(
    zip,
    { ffmpeg: exe, "README.txt": "readme" },
    { format: "zip" },
  );
  const out = join(dir, "out");
  expect(await extractArchive(zip, out, { glob: "ffmpeg" })).toBe(1);
  expect(readdirSync(out)).toEqual(["ffmpeg"]);
  expect(statSync(join(out, "ffmpeg")).mode & 0o777).toBe(0o755);
});

test("strip drops leading components and merges into what is there, as tar does", async () => {
  const dir = scratch();
  const tgz = join(dir, "pkg.tar.gz");
  await Bun.Archive.write(
    tgz,
    {
      "pkg-1/bin/tool": exe,
      "pkg-1/support/config.sub": "new",
      "pkg-1/top.txt": "top",
    },
    { compress: "gzip" },
  );
  const out = join(dir, "out");
  mkdirSync(join(out, "support"), { recursive: true });
  writeFileSync(join(out, "support", "config.sub"), "old");
  writeFileSync(join(out, "support", "kept"), "kept");

  await extractArchive(tgz, out, { strip: 1 });
  expect(readdirSync(out).sort()).toEqual(["bin", "support", "top.txt"]);
  expect(statSync(join(out, "bin", "tool")).mode & 0o777).toBe(0o755);
  expect(readFileSync(join(out, "support", "config.sub"), "utf8")).toBe("new");
  expect(readFileSync(join(out, "support", "kept"), "utf8")).toBe("kept");

  const one = join(dir, "one");
  await extractArchive(tgz, one, { glob: "pkg-1/bin/tool", strip: 2 });
  expect(readdirSync(one)).toEqual(["tool"]);
});

test("symlinks in a tarball are kept", async () => {
  const dir = scratch();
  const tree = join(dir, "tree");
  mkdirSync(join(tree, "bin"), { recursive: true });
  writeFileSync(join(tree, "bin", "real"), "x");
  symlinkSync("real", join(tree, "bin", "alias"));
  const tar = join(dir, "t.tar");
  const proc = Bun.spawnSync(["tar", "-cf", tar, "-C", tree, "."]);
  expect(proc.exitCode).toBe(0);
  const out = join(dir, "out");
  await extractArchive(tar, out);
  expect(lstatSync(join(out, "bin", "alias")).isSymbolicLink()).toBe(true);
  expect(readlinkSync(join(out, "bin", "alias"))).toBe("real");
});

test("a glob matching no member throws, like a missing member for unzip / tar", async () => {
  const dir = scratch();
  const zip = join(dir, "a.zip");
  await Bun.Archive.write(zip, { a: "a" }, { format: "zip" });
  await expect(
    extractArchive(zip, join(dir, "out"), { glob: "missing" }),
  ).rejects.toThrow(/no member matching "missing"/);
  // Each pattern must match, as each member named to unzip must exist.
  await expect(
    extractArchive(zip, join(dir, "out2"), { glob: ["a", "missing"] }),
  ).rejects.toThrow(/no member matching "missing"/);
});

test("strip leaves no staging folder behind", async () => {
  const dir = scratch();
  const tgz = join(dir, "p.tar.gz");
  await Bun.Archive.write(tgz, { "p/x": "x" }, { compress: "gzip" });
  await extractArchive(tgz, join(dir, "out"), { strip: 1 });
  expect(readdirSync(dir).sort()).toEqual(["out", "p.tar.gz"]);
  expect(readdirSync(join(dir, "out"))).toEqual(["x"]);
});
