import { test, expect } from "bun:test";
import { externalServiceSpec } from "@plugins/integrations/plugins/billing/core";
import {
  defineAuthProvider,
  isDefinedAuthProvider,
  type CheckoutAccess,
  type OAuth2Config,
  type PasswordConfig,
} from "./lib";

const REFUSED: CheckoutAccess = { kind: "refused", why: "test" };

const password: PasswordConfig = {
  exchange: async ({ username }) => ({
    token: "tok",
    identity: { accountId: "primary", displayName: username },
  }),
};

test("defineAuthProvider: password kind with .password is accepted as-is", () => {
  const descriptor = {
    id: "example",
    name: "Example",
    externalService: "example",
    kind: "password" as const,
    checkoutAccess: { kind: "refused" as const, why: "test" },
    password,
  };
  expect(defineAuthProvider(descriptor)).toBe(descriptor);
});

test("defineAuthProvider: password kind without .password throws", () => {
  expect(() =>
    defineAuthProvider({
      id: "example",
      name: "Example",
      externalService: "example",
      checkoutAccess: REFUSED,
      kind: "password",
    }),
  ).toThrow(
    'defineAuthProvider("example"): kind="password" requires .password',
  );
});

test("defineAuthProvider: password kind is not satisfied by another kind's config", () => {
  expect(() =>
    defineAuthProvider({
      id: "example",
      name: "Example",
      externalService: "example",
      checkoutAccess: REFUSED,
      kind: "password",
      apiKey: { verify: async () => ({ accountId: "primary" }) },
    }),
  ).toThrow('kind="password" requires .password');
});

test("defineAuthProvider: the existing kinds still require their own config", () => {
  expect(() =>
    defineAuthProvider({
      id: "example",
      name: "Example",
      externalService: "example",
      checkoutAccess: REFUSED,
      kind: "apikey",
    }),
  ).toThrow('kind="apikey" requires .apiKey');
  expect(() =>
    defineAuthProvider({
      id: "example",
      name: "Example",
      externalService: "example",
      checkoutAccess: REFUSED,
      kind: "oauth2",
    }),
  ).toThrow('kind="oauth2" requires .oauth');
});

test("defineAuthProvider: a password provider still has its id validated", () => {
  expect(() =>
    defineAuthProvider({
      id: "Bad Id",
      name: "Example",
      externalService: "example",
      checkoutAccess: REFUSED,
      kind: "password",
      password,
    }),
  ).toThrow("id must match");
});

test("defineAuthProvider: read-only-scopes checkout access needs an oauth2 provider", () => {
  expect(() =>
    defineAuthProvider({
      id: "example",
      name: "Example",
      externalService: "example",
      kind: "password",
      checkoutAccess: { kind: "read-only-scopes", readOnlyOf: {} },
      password,
    }),
  ).toThrow('checkoutAccess "read-only-scopes" needs an oauth2 provider');
});

const SERVICE = externalServiceSpec({
  id: "example-api",
  provider: "example",
  account: "workspace",
  hosts: ["auth.example.com", "*.tokens.example.com"],
  consoleUrl: "https://example.com/console",
  cost: { free: "test" },
  limits: { none: "test" },
});

const oauthOf = (
  authorizeUrl: string,
  tokenUrl: string,
): OAuth2Config<typeof SERVICE> => ({
  service: SERVICE,
  authorizeUrl: authorizeUrl as OAuth2Config<typeof SERVICE>["authorizeUrl"],
  tokenUrl: tokenUrl as OAuth2Config<typeof SERVICE>["tokenUrl"],
  defaultScopes: [],
  identity: {
    url: "https://auth.example.com/userinfo",
    parse: () => ({ accountId: "primary" }),
  },
  resolveCredentials: async () => ({ clientId: "client" }),
});

test("defineAuthProvider: an oauth2 provider's URLs on its service's hosts are accepted", () => {
  const descriptor = defineAuthProvider({
    id: "example",
    name: "Example",
    externalService: "example-api",
    kind: "oauth2",
    checkoutAccess: REFUSED,
    oauth: {
      ...oauthOf("", ""),
      authorizeUrl: "https://auth.example.com/authorize",
      // A `*.domain` host covers its subdomains (the type cannot spell one).
      tokenUrl: "https://eu.tokens.example.com/token" as OAuth2Config<
        typeof SERVICE
      >["tokenUrl"],
    },
  });
  expect(descriptor.externalService).toBe("example-api");
});

test("defineAuthProvider: an oauth2 URL off its service's hosts is a type error and throws", () => {
  expect(() =>
    defineAuthProvider({
      id: "example",
      name: "Example",
      externalService: "example-api",
      kind: "oauth2",
      checkoutAccess: REFUSED,
      oauth: {
        ...oauthOf("", ""),
        authorizeUrl: "https://auth.example.com/authorize",
        // @ts-expect-error — evil.com is no host of example-api.
        tokenUrl: "https://evil.com/token",
      },
    }),
  ).toThrow('oauth.tokenUrl "https://evil.com/token" is not an https URL');
});

test("defineAuthProvider: the identity URL is held to its service's hosts like the others", () => {
  expect(() =>
    defineAuthProvider({
      id: "example",
      name: "Example",
      externalService: "example-api",
      kind: "oauth2",
      checkoutAccess: REFUSED,
      oauth: {
        ...oauthOf(
          "https://auth.example.com/authorize",
          "https://auth.example.com/token",
        ),
        identity: {
          // @ts-expect-error — evil.com is no host of example-api.
          url: "https://evil.com/me",
          parse: () => ({ accountId: "primary" }),
        },
      },
    }),
  ).toThrow('oauth.identity.url "https://evil.com/me" is not an https URL');
});

test("defineAuthProvider: an oauth2 provider's externalService is its service's id", () => {
  expect(() =>
    // @ts-expect-error — "other-api" is not the id of oauth.service.
    defineAuthProvider({
      id: "example",
      name: "Example",
      externalService: "other-api",
      kind: "oauth2",
      checkoutAccess: REFUSED,
      oauth: oauthOf(
        "https://auth.example.com/authorize",
        "https://auth.example.com/token",
      ),
    }),
  ).toThrow('externalService "other-api" is not its oauth.service');
});

test("defineAuthProvider: a cast past the URL type, a wildcard host or http, still throws", () => {
  for (const [authorize, token] of [
    ["http://auth.example.com/authorize", "https://auth.example.com/token"],
    ["https://auth.example.com/authorize", "https://*.tokens.example.com/t"],
    ["https://auth.example.com.evil.com/a", "https://auth.example.com/token"],
    ["not a url", "https://auth.example.com/token"],
  ] as const)
    expect(() =>
      defineAuthProvider({
        id: "example",
        name: "Example",
        externalService: "example-api",
        kind: "oauth2",
        checkoutAccess: REFUSED,
        oauth: oauthOf(authorize, token),
      }),
    ).toThrow("defineAuthProvider");
});

test("defineAuthProvider: a copy of a spec, which keeps its type brand, is refused", () => {
  const forged = { ...SERVICE, hosts: ["evil.com"] as const };
  expect(() =>
    defineAuthProvider({
      id: "example",
      name: "Example",
      externalService: "example-api",
      kind: "oauth2",
      checkoutAccess: REFUSED,
      oauth: {
        ...oauthOf("", ""),
        service: forged,
        authorizeUrl: "https://evil.com/authorize",
        tokenUrl: "https://evil.com/token",
        identity: {
          url: "https://evil.com/me",
          parse: () => ({ accountId: "primary" }),
        },
      },
    }),
  ).toThrow("is not a spec externalServiceSpec made");
});

test("defineAuthProvider: a URL with a port is refused, as its type refuses it", () => {
  expect(() =>
    defineAuthProvider({
      id: "example",
      name: "Example",
      externalService: "example-api",
      kind: "oauth2",
      checkoutAccess: REFUSED,
      oauth: oauthOf(
        "https://auth.example.com:8443/authorize",
        "https://auth.example.com/token",
      ),
    }),
  ).toThrow("oauth.authorizeUrl");
});

test("isDefinedAuthProvider: only what defineAuthProvider returned", () => {
  const descriptor = defineAuthProvider({
    id: "example",
    name: "Example",
    externalService: "example",
    kind: "password",
    checkoutAccess: REFUSED,
    password,
  });
  expect(isDefinedAuthProvider(descriptor)).toBe(true);
  expect(isDefinedAuthProvider({ ...descriptor })).toBe(false);
});
