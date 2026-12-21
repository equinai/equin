import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  asAppPath,
  type AppPath,
} from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";
import {
  applyOverrideHashes,
  originRelOfOverride,
} from "./override-hash-stamp";

let configDir: AppPath;

beforeEach(() => {
  configDir = asAppPath(mkdtempSync(join(tmpdir(), "override-hash-")));
});
afterEach(() => {
  rmSync(configDir, { recursive: true, force: true });
});

function write(rel: string, content: string): void {
  const full = join(configDir, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

function read(rel: string): string {
  return readFileSync(join(configDir, rel), "utf8");
}

test("a scoped override anchors to the base origin", () => {
  expect(originRelOfOverride("ui/theme-engine/@app/jukebox/theme.jsonc")).toBe(
    "ui/theme-engine/theme.origin.jsonc",
  );
  expect(originRelOfOverride("ui/theme-engine/theme.jsonc")).toBe(
    "ui/theme-engine/theme.origin.jsonc",
  );
  expect(originRelOfOverride("@app/home/top.jsonc")).toBe("top.origin.jsonc");
});

test("a hand-written override without a header gets its origin's hash", async () => {
  write("a/b/theme.origin.jsonc", '// @hash 81ba03048557\n{ "x": 1 }\n');
  write("a/b/@app/mail/theme.jsonc", '{\n  // mine\n  "x": 2\n}\n');
  write("a/b/theme.jsonc", '{ "x": 3 }\n');

  const stamped = await applyOverrideHashes({ configDir });

  expect(stamped).toEqual(["a/b/@app/mail/theme.jsonc", "a/b/theme.jsonc"]);
  expect(read("a/b/@app/mail/theme.jsonc")).toBe(
    '// @hash 81ba03048557\n{\n  // mine\n  "x": 2\n}\n',
  );
  expect(read("a/b/theme.jsonc").startsWith("// @hash 81ba03048557\n")).toBe(
    true,
  );
});

test("a present header, stale or not, is the author's and is kept", async () => {
  write("a/theme.origin.jsonc", '// @hash 81ba03048557\n{ "x": 1 }\n');
  write("a/theme.jsonc", '// @hash 000000000000\n{ "x": 2 }\n');

  expect(await applyOverrideHashes({ configDir })).toEqual([]);
  expect(read("a/theme.jsonc")).toBe('// @hash 000000000000\n{ "x": 2 }\n');
});

test("an override with no origin beside it is left for the check to name", async () => {
  write("a/@app/mail/gone.jsonc", '{ "x": 2 }\n');

  expect(await applyOverrideHashes({ configDir })).toEqual([]);
  expect(read("a/@app/mail/gone.jsonc")).toBe('{ "x": 2 }\n');
});

test("a header that does not parse is refused, never stamped over", async () => {
  write("a/theme.origin.jsonc", '// @hash 81ba03048557\n{ "x": 1 }\n');
  write("a/theme.jsonc", '//@hash 000000000000\n{ "x": 2 }\n');

  await expect(applyOverrideHashes({ configDir })).rejects.toThrow(
    /looks like a \/\/ @hash header/,
  );
  expect(read("a/theme.jsonc")).toBe('//@hash 000000000000\n{ "x": 2 }\n');
});
