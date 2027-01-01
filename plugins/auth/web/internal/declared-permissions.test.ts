import { expect, test } from "bun:test";
import { defineOAuthPermission } from "@plugins/auth/core";
import type { AuthPermissionContribution } from "../slots";
import { declaredRequirements } from "./declared-permissions";

const always: AuthPermissionContribution = {
  permission: defineOAuthPermission({
    providerId: "google",
    scopes: ["a"],
    feature: "Always",
    whenMissing: "attention",
  }),
};
const gated: AuthPermissionContribution = {
  permission: defineOAuthPermission({
    providerId: "google",
    scopes: ["b"],
    feature: "Gated",
    whenMissing: "attention",
  }),
  useEnabled: () => ({
    status: "ready",
    data: true,
    refetch: () => Promise.resolve(),
  }),
};

test("an ungated requirement is on with no probe", () => {
  expect(declaredRequirements([always], [])).toEqual({
    state: "known",
    requirements: [always],
  });
});

test("a gated requirement is pending until its probe answers, never an empty list", () => {
  expect(declaredRequirements([always, gated], [])).toEqual({
    state: "pending",
  });
  expect(
    declaredRequirements(
      [always, gated],
      [{ requirement: gated, enabled: { state: "pending" } }],
    ),
  ).toEqual({ state: "pending" });
  expect(
    declaredRequirements(
      [always, gated],
      [{ requirement: gated, enabled: false }],
    ),
  ).toEqual({ state: "known", requirements: [always] });
  expect(
    declaredRequirements(
      [always, gated],
      [{ requirement: gated, enabled: true }],
    ),
  ).toEqual({ state: "known", requirements: [always, gated] });
});

test("a failed read is an error naming the requirement, even beside one still pending", () => {
  const other: AuthPermissionContribution = {
    ...gated,
    permission: defineOAuthPermission({
      ...gated.permission,
      feature: "Other",
    }),
  };
  expect(
    declaredRequirements(
      [other, gated],
      [{ requirement: gated, enabled: { state: "failed", message: "boom" } }],
    ),
  ).toEqual({ state: "failed", reason: "Gated", message: "boom" });
  // A probe that answered stands over another scope's failed one.
  expect(
    declaredRequirements(
      [gated],
      [
        { requirement: gated, enabled: { state: "failed", message: "boom" } },
        { requirement: gated, enabled: true },
      ],
    ),
  ).toEqual({ state: "known", requirements: [gated] });
});
