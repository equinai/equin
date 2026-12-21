import { expect, test } from "vitest";
import type { PermissionInfo } from "../../core";
import { ceremonyFor } from "../internal/grant-answer";
import type { PermissionRead } from "../internal/registry";

const declared = (over: Partial<PermissionInfo> = {}): PermissionRead => ({
  kind: "declared",
  info: {
    id: "test.x",
    summary: "test",
    declared: "signed",
    raised: null,
    raisable: false,
    recorded: null,
    clickWhileNoPasskey: false,
    ...over,
  },
});
const loading = { kind: "loading" } as const;
const none = { kind: "ready", primaries: [] } as const;
const one = { kind: "ready", primaries: ["cred-1"] } as const;

test("an approved grant is a click, whatever else is known", () => {
  expect(ceremonyFor({ level: "approved" }, loading, loading)).toEqual({
    kind: "ready",
    ceremony: { kind: "click" },
  });
});

test("a signed grant is a signature, and never offers a click once a passkey exists", () => {
  expect(ceremonyFor({ level: "signed" }, loading, declared()).kind).toBe(
    "loading",
  );
  expect(
    ceremonyFor(
      { level: "signed" },
      one,
      declared({ clickWhileNoPasskey: true }),
    ),
  ).toEqual({
    kind: "ready",
    ceremony: { kind: "touch-id", credentialIds: ["cred-1"] },
  });
});

test("before the first passkey, only the permission's own fallback allows a click", () => {
  const first = (p: PermissionRead) =>
    ceremonyFor({ level: "signed" }, none, p);
  expect(first(loading).kind).toBe("loading");
  for (const [p, clickAllowed] of [
    [declared(), false],
    [{ kind: "undeclared" }, false],
    [declared({ clickWhileNoPasskey: true }), true],
  ] as const)
    expect(first(p)).toEqual({
      kind: "ready",
      ceremony: { kind: "first-passkey", clickAllowed },
    });
});
