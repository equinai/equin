import { afterEach, expect, test } from "bun:test";
import {
  envEntries,
  setEnv,
  unsetEnv,
} from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import { readStartedBy } from "@plugins/packages/plugins/started-by/core";
import { spawnEnv } from "./steps";

afterEach(() => unsetEnv("OP_STARTED_BY"));

const told = (env: Record<string, string>) => {
  const [key] = Object.keys(envEntries({ OP_STARTED_BY: "" }));
  setEnv("OP_STARTED_BY", env[key!]!);
  return readStartedBy();
};

test("a job's child is told it is equin's, and which run it is", () => {
  expect(told(spawnEnv({}, "sjr-1", {}))).toEqual({
    by: "equin",
    parent: "sjr-1",
  });
});

test("one whose asker is not known says so, never a guess", () => {
  expect(told(spawnEnv({ startedBy: null }, "sjr-3", {})).by).toBeNull();
});

test("a run a person asked for says so, and keeps its own entries", () => {
  const env = spawnEnv(
    { startedBy: "user", envOverrides: { MINE: "1", SWITCH: "mine" } },
    "sjr-2",
    { SWITCH: "job", OTHER: "1" },
  );
  expect(told(env)).toEqual({ by: "user", parent: "sjr-2" });
  expect(env).toMatchObject({ MINE: "1", SWITCH: "mine", OTHER: "1" });
});
