import { afterEach, expect, test } from "bun:test";
import {
  setEnv,
  unsetEnv,
} from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import { readStartedBy, startedByEnv, type StartedBy } from "./started-by";

afterEach(() => unsetEnv("OP_STARTED_BY"));

test("what the spawn says is what the child reads", () => {
  for (const said of [
    { by: "equin", parent: "sjr-1" },
    { by: "user", parent: null },
    { by: null, parent: "op-1" },
  ] satisfies StartedBy[]) {
    setEnv("OP_STARTED_BY", Object.values(startedByEnv(said))[0]!);
    expect(readStartedBy()).toEqual(said);
  }
});

test("no entry, or one that cannot be read, is not known", () => {
  const unknown = { by: null, parent: null };
  expect(readStartedBy()).toEqual(unknown);
  for (const raw of ["", "equin", "null", "[]", '{"by":"equ', "7"]) {
    setEnv("OP_STARTED_BY", raw);
    expect(readStartedBy()).toEqual(unknown);
  }
});

test("each half is judged alone: a newer starter keeps its parent", () => {
  setEnv("OP_STARTED_BY", '{"by":"robot","parent":"sjr-1","later":1}');
  expect(readStartedBy()).toEqual({ by: null, parent: "sjr-1" });
  setEnv("OP_STARTED_BY", '{"by":"equin","parent":5}');
  expect(readStartedBy()).toEqual({ by: "equin", parent: null });
});
