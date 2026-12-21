import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { AuthProviderDescriptor } from "@plugins/auth/core";
import type { StoredAccount } from "./token-store";

/** What the provider's live check was handed, in order. */
const verified: string[] = [];
const stored: { providerId: string; account: StoredAccount }[] = [];

const provider = {
  id: "keyed",
  name: "Keyed",
  kind: "apikey",
  checkoutAccess: { kind: "cannot-write", why: "test" },
  apiKey: {
    verify: (key: string) => {
      verified.push(key);
      return Promise.resolve({ accountId: "primary", displayName: "Keyed" });
    },
  },
} as unknown as AuthProviderDescriptor;

void mock.module("./registry", () => ({ getProvider: () => provider }));
void mock.module("./token-store", () => ({
  setAccount: (providerId: string, _id: string, account: StoredAccount) => {
    stored.push({ providerId, account });
    return Promise.resolve();
  },
  deleteAccount: () => Promise.resolve(),
}));
void mock.module("./auth-state", () => ({
  invalidateAuthStateCache: () => {},
}));
void mock.module("./auth-resource", () => ({ notifyAuthState: () => {} }));

const { setApiKey } = await import("./actions");

beforeEach(() => {
  verified.length = 0;
  stored.length = 0;
});

describe("setApiKey", () => {
  test.each([
    ["an auth key", "AQ.Ab8RN6Kq3xT-fake_auth-key"],
    ["a classic key", `AIza${"k".repeat(35)}`],
    ["any other shape", "sk-whatever-the-provider-makes-next"],
  ])(
    "stores %s once the provider's live check passes — no format check",
    async (_label, key) => {
      await setApiKey("keyed", key);
      expect(verified).toEqual([key]);
      expect(stored.map((s) => s.account.apiKey)).toEqual([key]);
    },
  );

  test("the space or line break a paste carries around the key is trimmed before the check and the store", async () => {
    await setApiKey("keyed", "  AQ.Ab8RN6Kq3xT-fake_auth-key\n");
    expect(verified).toEqual(["AQ.Ab8RN6Kq3xT-fake_auth-key"]);
    expect(stored[0]?.account.apiKey).toBe("AQ.Ab8RN6Kq3xT-fake_auth-key");
  });

  test.each([
    ["a line break", "AQ.Ab8RN6\nKq3xT"],
    ["a zero-width space", "AQ.Ab8RN6\u200bKq3xT"],
    ["a smart quote", "AQ.Ab8RN6\u2019Kq3xT"],
  ])(
    "%s inside the key is refused in words, before any call",
    async (_l, key) => {
      await expect(setApiKey("keyed", key)).rejects.toThrow(
        /a character inside it no key contains/,
      );
      expect(verified).toEqual([]);
      expect(stored).toEqual([]);
    },
  );
});
