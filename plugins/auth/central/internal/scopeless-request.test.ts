import { expect, test } from "bun:test";
import type { AuthProviderDescriptor } from "@plugins/auth/core";
import { scopelessRequest } from "./scopeless-request";

const oauth = (defaultScopes: string[]) =>
  ({
    name: "Google",
    kind: "oauth2",
    oauth: { defaultScopes },
  }) as unknown as AuthProviderDescriptor;

test("an OAuth token asked for without scopes is refused, and says how to ask", () => {
  expect(scopelessRequest(oauth(["openid"]), {})).toMatchObject({ ok: false });
  expect(
    scopelessRequest(oauth(["openid"]), { scopes: [] })?.message,
  ).toContain("defineOAuthPermission");
  expect(scopelessRequest(oauth(["openid"]), { scopes: ["a"] })).toBeNull();
});

test("a provider without scopes, and a static credential, have none to name", () => {
  expect(scopelessRequest(oauth([]), {})).toBeNull();
  expect(
    scopelessRequest(
      { name: "Gemini", kind: "apikey" } as unknown as AuthProviderDescriptor,
      {},
    ),
  ).toBeNull();
});
