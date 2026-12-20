import { afterEach, describe, expect, test } from "bun:test";
import {
  envName,
  readEnv,
  unsetEnv,
} from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import { withEnv } from "@plugins/infra/plugins/launcher/plugins/env-names/core/testing";
import { spawnCaptured } from "@plugins/infra/plugins/spawn/core";
import { callDeadlineArg } from "../core";
import { adoptCallDeadlineArg, takeCallDeadline } from "./call-deadline";

describe("takeCallDeadline", () => {
  test("no deadline in the call: null", async () => {
    await withEnv({ CALL_DEADLINE: undefined }, () => {
      expect(takeCallDeadline()).toBeNull();
    });
  });

  test("returns the deadline and removes it from this process's env", async () => {
    await withEnv({ CALL_DEADLINE: "1797263753000" }, () => {
      expect(takeCallDeadline()).toBe(1797263753000);
      expect(readEnv("CALL_DEADLINE")).toBeUndefined();
      expect(takeCallDeadline()).toBeNull();
    });
  });

  test("a child spawned after the take does not inherit it", async () => {
    await withEnv({ CALL_DEADLINE: "1797263753000" }, async () => {
      takeCallDeadline();
      const child = await spawnCaptured(
        ["sh", "-c", `printf '[%s]' "$${envName("CALL_DEADLINE")}"`],
        { timeoutMs: 30_000 },
      );
      expect(child.stdout).toBe("[]");
    });
  });

  test("a value that is no instant throws", async () => {
    await withEnv({ CALL_DEADLINE: "soon" }, () => {
      expect(() => takeCallDeadline()).toThrow(/not an epoch-ms instant/);
    });
  });
});

describe("adoptCallDeadlineArg", () => {
  afterEach(() => unsetEnv("CALL_DEADLINE"));

  test("the argument right after the command becomes the exported deadline", () => {
    const argv = [
      "bun",
      "cli.ts",
      "push",
      callDeadlineArg(1797780000000),
      "-m",
      "x",
    ];
    adoptCallDeadlineArg(argv);
    expect(argv).toEqual(["bun", "cli.ts", "push", "-m", "x"]);
    expect(takeCallDeadline()).toBe(1797780000000);
    expect(readEnv("CALL_DEADLINE")).toBeUndefined();
  });

  test("anywhere else, or anything else, is left alone", () => {
    for (const argv of [
      ["bun", "cli.ts", "run", "script.ts", callDeadlineArg(5)],
      ["bun", "cli.ts", "push", "-m", callDeadlineArg(5)],
      ["bun", "cli.ts", "push", "--call-deadline=soon"],
      ["bun", "cli.ts", "push"],
      ["bun", "cli.ts", "build", callDeadlineArg(5)],
    ]) {
      const before = [...argv];
      adoptCallDeadlineArg(argv);
      expect(argv).toEqual(before);
      expect(readEnv("CALL_DEADLINE")).toBeUndefined();
    }
  });
});
