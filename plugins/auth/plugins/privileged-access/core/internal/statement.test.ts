import { describe, expect, test } from "bun:test";
import {
  ApproversChangeStatementSchema,
  canonicalJson,
  grantStatement,
  GrantStatementSchema,
  statementTime,
} from "./statement";

describe("canonicalJson", () => {
  test("sorts keys at every depth, no whitespace", () => {
    expect(canonicalJson({ b: 1, a: { d: true, c: ["x", 2] } })).toBe(
      '{"a":{"c":["x",2],"d":true},"b":1}',
    );
  });
  test("refuses floats, null and non-ASCII keys", () => {
    expect(() => canonicalJson({ a: 1.5 })).toThrow(/safe integer/);
    expect(() => canonicalJson({ a: null as unknown as string })).toThrow(
      /no value/,
    );
    expect(() => canonicalJson({ é: "x" })).toThrow(/ASCII/);
  });
  test("escapes strings as JSON does", () => {
    expect(canonicalJson({ r: 'a "q" \n' })).toBe('{"r":"a \\"q\\" \\n"}');
  });
});

describe("grantStatement", () => {
  const grant = {
    id: "pgr-1",
    permission: "main.write",
    conversationId: "conv-1",
    taskId: "task-1",
    reason: "fix",
    minutes: 60,
    uses: "window" as const,
    signedScope: { conversationId: "conv-1" },
  };
  const site = {
    origin: "http://equin.localhost:8700",
    rpId: "equin.localhost",
  };
  test("expires minutes after it is issued; the scope is the permission's plus notAfter", () => {
    const s = grantStatement(grant, new Date("2026-12-08T10:00:00.123Z"), site);
    expect(s.kind).toBe("main.write");
    expect(s.issuedAt).toBe("2026-12-08T10:00:00Z");
    expect(s.expiresAt).toBe("2026-12-08T11:00:00Z");
    expect(s.scope).toEqual({
      conversationId: "conv-1",
      notAfter: "2026-12-08T11:00:00Z",
    });
    expect(GrantStatementSchema.parse(s)).toEqual(s);
  });
  test("statementTime drops milliseconds", () => {
    expect(statementTime(new Date("2026-01-02T03:04:05.999Z"))).toBe(
      "2026-01-02T03:04:05Z",
    );
  });
  test("any permission's scope is signed as given, keys sorted", () => {
    const s = grantStatement(
      {
        ...grant,
        permission: "account.write",
        signedScope: { providerId: "google", checkout: "att-1" },
      },
      new Date("2026-12-08T10:00:00.400Z"),
      site,
    );
    expect(canonicalJson(s)).toContain(
      '"scope":{"checkout":"att-1","notAfter":"2026-12-08T11:00:00Z","providerId":"google"}',
    );
  });
  test("a scope naming notAfter is refused, never overwritten", () => {
    expect(() =>
      grantStatement(
        { ...grant, signedScope: { notAfter: "2030-01-01T00:00:00Z" } },
        new Date("2026-12-08T10:00:00Z"),
        site,
      ),
    ).toThrow(/notAfter/);
  });
  test("the envelope is strict: an unknown field, another use or version is no grant statement", () => {
    const s = grantStatement(grant, new Date("2026-12-08T10:00:00Z"), site);
    for (const bad of [
      { ...s, extra: 1 },
      { ...s, uses: "twice" },
      { ...s, v: 2 },
      { ...s, scope: { conversationId: "conv-1" } },
    ])
      expect(GrantStatementSchema.safeParse(bad).success).toBe(false);
  });
});

describe("ApproversChangeStatementSchema", () => {
  const change = (over: Record<string, unknown> = {}) => ({
    v: 1,
    kind: "approvers.change",
    uses: "once",
    grantId: `nonce-${"0f".repeat(16)}`,
    issuedAt: "2026-12-08T10:00:00Z",
    expiresAt: "2026-12-08T11:00:00Z",
    origin: "http://equin.localhost:8700",
    rpId: "equin.localhost",
    reason: "add a passkey",
    scope: {
      add: { credentialId: "Ab_-1", publicKey: "MFkw", role: "primary" },
    },
    ...over,
  });
  test("takes only what every box would apply", () => {
    expect(ApproversChangeStatementSchema.safeParse(change()).success).toBe(
      true,
    );
    for (const bad of [
      { grantId: "pgr-1796000000-cccccc" },
      { grantId: `nonce-${"0F".repeat(16)}` },
      { scope: { remove: "has space" } },
      { scope: { remove: "a+b/c=" } },
      {
        scope: {
          add: { credentialId: "a b", publicKey: "MFkw", role: "primary" },
        },
      },
    ])
      expect(
        ApproversChangeStatementSchema.safeParse(change(bad)).success,
      ).toBe(false);
  });
});
