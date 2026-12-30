import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { asAppPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import {
  CLAUDE_SETTINGS_REL_PATH,
  ClaudeSettingsClosedError,
  generateClaudeSettings,
  renderClaudeSettings,
} from "./claude-settings-gen";

let root: string;
let file: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "claude-settings-gen-"));
  file = join(root, CLAUDE_SETTINGS_REL_PATH);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `{ "env": { "A": "1" } }\n`);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

// A read-only file stands in for Claude Code's sandbox.
test("a settings file this process may not write: the error holds the wanted content", async () => {
  chmodSync(file, 0o444);
  const err: unknown = await generateClaudeSettings({
    root: asAppPath(root),
  }).catch((e: unknown) => e);
  if (!(err instanceof ClaudeSettingsClosedError)) throw err;
  expect(readFileSync(file, "utf8")).toBe(`{ "env": { "A": "1" } }\n`);
  const wanted = / {2}(\/.*settings\.json)\n/.exec(err.message)![1]!;
  const content = readFileSync(wanted, "utf8");
  rmSync(dirname(wanted), { recursive: true });
  expect(content).toContain(`"A": "1"`);
  // What it asks for is what lets the next run through, unwritten.
  chmodSync(file, 0o644);
  writeFileSync(file, content);
  chmodSync(file, 0o444);
  await generateClaudeSettings({ root: asAppPath(root) });
  expect(JSON.parse(renderClaudeSettings(asAppPath(root)))).toEqual(
    JSON.parse(content),
  );
});
