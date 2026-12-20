import { expect, test } from "bun:test";
import type { DepRow, DepState } from "@plugins/infra/plugins/deps/core";
import { foldDepSetup } from "./dep-setup";

const set = { deps: ["py", "model"], sizeHint: "≈2.8 GB" } as const;

function row(
  id: string,
  state: DepState,
  kept: boolean,
  sizeHint: string,
): DepRow {
  return {
    id,
    owner: "media/speech",
    description: "",
    sizeHint,
    kind: "test",
    source: "test",
    updates: { kind: "none", reason: "test" },
    kept,
    state,
  };
}

const ready: DepState = {
  kind: "ready",
  identity: "x",
  bytes: 1,
  lastUsed: null,
};
const absent: DepState = { kind: "absent" };
const installing = (logTail: string[]): DepState => ({
  kind: "installing",
  since: "t",
  logTail,
});

test("never set up: an opt-in for the whole set", () => {
  expect(
    foldDepSetup(
      [
        row("py", absent, false, "≈300 MB"),
        row("model", absent, false, "≈2.5 GB"),
      ],
      set,
    ),
  ).toEqual({ kind: "absent", sizeHint: "≈2.8 GB", update: false });
});

test("set up before, then an upgrade moved the env: an update of what is missing", () => {
  expect(
    foldDepSetup(
      [
        row("py", absent, true, "≈300 MB"),
        row("model", ready, true, "≈2.5 GB"),
      ],
      set,
    ),
  ).toEqual({ kind: "absent", sizeHint: "≈300 MB", update: true });
});

test("installed: ready", () => {
  expect(
    foldDepSetup(
      [row("py", ready, true, "≈300 MB"), row("model", ready, true, "≈2.5 GB")],
      set,
    ),
  ).toEqual({ kind: "ready" });
});

test("every one absent, no whole-set hint: the rows' own hints joined", () => {
  expect(
    foldDepSetup(
      [
        row("py", absent, false, "≈300 MB"),
        row("model", absent, false, "≈2.5 GB"),
      ],
      { deps: ["py", "model"] },
    ),
  ).toEqual({ kind: "absent", sizeHint: "≈300 MB + ≈2.5 GB", update: false });
});

test("a failed dependency wins over an installing one", () => {
  expect(
    foldDepSetup(
      [
        row("py", installing(["step"]), true, "≈300 MB"),
        row(
          "model",
          { kind: "failed", message: "boom", at: "t" },
          true,
          "≈2.5 GB",
        ),
      ],
      set,
    ),
  ).toEqual({ kind: "failed", message: "boom" });
});

test("installing: its last log line", () => {
  expect(
    foldDepSetup(
      [
        row("py", installing(["a", "b"]), true, "≈300 MB"),
        row("model", absent, true, "≈2.5 GB"),
      ],
      set,
    ),
  ).toEqual({ kind: "installing", line: "b" });
});

test("a dependency with no row throws", () => {
  expect(() => foldDepSetup([row("py", ready, true, "≈300 MB")], set)).toThrow(
    /"model" is not declared/,
  );
});
