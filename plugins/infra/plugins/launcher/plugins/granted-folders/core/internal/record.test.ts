import { describe, expect, test } from "bun:test";
import {
  closedByUserFor,
  foldersFor,
  withAlways,
  type FolderGrants,
} from "./record";

const always = (path: string, ...askedBy: string[]) => ({
  path,
  conversationId: askedBy[0] ?? "conv-0",
  askedBy,
  reason: "r",
  at: "2026-12-22T00:00:00.000Z",
});
const window = (path: string, conversationId: string, expiresAt: string) => ({
  grantId: `g-${path}`,
  path,
  conversationId,
  expiresAt,
});
const now = Date.parse("2026-12-22T10:00:00.000Z");
const later = "2026-12-22T11:00:00.000Z";
const record: FolderGrants = {
  always: [always("/b", "conv-1", "conv-3")],
  windows: [
    window("/a", "conv-1", later),
    window("/c", "conv-2", later),
    window("/d", "conv-1", "2026-12-22T09:59:59.000Z"),
  ],
};

test("a conversation has every always folder and its own open windows", () => {
  expect(foldersFor([record], "conv-1", now)).toEqual([
    { path: "/a", asked: true },
    { path: "/b", asked: true },
  ]);
  expect(foldersFor([record], "conv-9", now)).toEqual([
    { path: "/b", asked: false },
  ]);
  expect(foldersFor([record], "conv-3", now)).toEqual([
    { path: "/b", asked: true },
  ]);
});

test("a folder in two records is one, asked for if either says so", () => {
  const own: FolderGrants = {
    always: [],
    windows: [window("/b", "conv-9", later)],
  };
  expect(foldersFor([record, own], "conv-9", now)).toEqual([
    { path: "/b", asked: true },
  ]);
});

describe("windows that grant nothing", () => {
  const at = Date.parse("2026-12-22T10:00:00Z");
  const w = {
    grantId: "g",
    path: "/x/a",
    conversationId: "conv-1",
    expiresAt: "2026-12-22T11:00:00Z",
  };
  const always = {
    path: "/x/a",
    conversationId: "conv-0",
    askedBy: ["conv-0"],
    reason: "r",
    at: "2026-12-22T09:00:00Z",
  };

  test("a held one marks an always-allowed folder as asked, and ends with it", () => {
    const held = { always: [], windows: [{ ...w, held: true }] };
    expect(
      foldersFor([{ always: [always], windows: [] }, held], "conv-1", at),
    ).toEqual([{ path: "/x/a", asked: true }]);
    expect(foldersFor([held], "conv-1", at)).toEqual([]);
  });

  test("one the user closed is known as closed to its own agent only", () => {
    const records = [{ always: [], windows: [{ ...w, closedByUser: true }] }];
    expect(foldersFor(records, "conv-1", at)).toEqual([]);
    expect(closedByUserFor(records, "conv-1")).toEqual(["/x/a"]);
    expect(closedByUserFor(records, "conv-2")).toEqual([]);
  });
});

test("a second Always allow on a folder keeps the first asker waiting for its restart", () => {
  const allow = (conversationId: string) => ({
    path: "/x/a",
    conversationId,
    reason: "r",
    at: "2026-12-22T09:00:00Z",
  });
  const both = withAlways(
    withAlways({ always: [], windows: [] }, allow("conv-1")),
    allow("conv-2"),
  );
  expect(both.always).toHaveLength(1);
  expect(foldersFor([both], "conv-1", 0)).toEqual([
    { path: "/x/a", asked: true },
  ]);
});
