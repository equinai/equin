import { afterAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pingForwarderHook } from "./gh";

const dir = mkdtempSync(join(tmpdir(), "gh-ping-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/**
 * A fake `gh` that logs each call's argv and answers `gh api repos/<r>/hooks`
 * with `hooks` (any other call answers `{}`).
 */
function fakeGh(
  name: string,
  hooks: unknown[],
): { gh: string; calls: () => string[] } {
  const gh = join(dir, name);
  const log = join(dir, `${name}.log`);
  const list = join(dir, `${name}.json`);
  writeFileSync(list, JSON.stringify(hooks));
  writeFileSync(
    gh,
    [
      "#!/bin/sh",
      `echo "$*" >> '${log}'`,
      'case "$2" in */hooks) cat ' + `'${list}'` + " ;; *) echo '{}' ;; esac",
    ].join("\n"),
  );
  chmodSync(gh, 0o755);
  writeFileSync(log, "");
  return {
    gh,
    calls: () => readFileSync(log, "utf8").trim().split("\n").filter(Boolean),
  };
}

const HOOK_URL = "https://webhook-forwarder.github.com/hook";

describe("pingForwarderHook", () => {
  test("a hook the extension has not activated yet is activated, then pinged — not a loss", async () => {
    const { gh, calls } = fakeGh("inactive", [
      { id: 7, active: false, config: { url: HOOK_URL } },
    ]);
    expect(await pingForwarderHook(gh, "o/r", true)).toEqual({
      kind: "pinged",
      hookId: "7",
    });
    expect(calls()).toEqual([
      "api repos/o/r/hooks",
      "api -X PATCH repos/o/r/hooks/7 -F active=true",
      "api -X POST repos/o/r/hooks/7/pings",
    ]);
  });

  test("an active hook is pinged without a PATCH", async () => {
    const { gh, calls } = fakeGh("active", [
      { id: 8, active: true, config: { url: HOOK_URL } },
      { id: 9, active: true, config: { url: "https://example.com/other" } },
    ]);
    expect(await pingForwarderHook(gh, "o/r", true)).toEqual({
      kind: "pinged",
      hookId: "8",
    });
    expect(calls()).toEqual([
      "api repos/o/r/hooks",
      "api -X POST repos/o/r/hooks/8/pings",
    ]);
  });

  test("no forwarder hook is a loss", async () => {
    const { gh } = fakeGh("none", []);
    expect(await pingForwarderHook(gh, "o/r", true)).toEqual({
      kind: "no-hook",
    });
  });

  test("after a sleep that can cost a hook, an inactive hook is a loss, not revived", async () => {
    const { gh, calls } = fakeGh("slept", [
      { id: 10, active: false, config: { url: HOOK_URL } },
    ]);
    expect(await pingForwarderHook(gh, "o/r", false)).toEqual({
      kind: "inactive",
      hookId: "10",
    });
    expect(calls()).toEqual(["api repos/o/r/hooks"]);
  });
});
