/**
 * Main's write gate against the REAL worktree DB, in rolled-back
 * transactions: a request, an approval (a click before any passkey, a
 * passkey's signature after), the token the gate then admits, and every way a
 * window closes; the watch / enforce decision for a tool with no token.
 *
 * Run: `./equin test plugins/auth/plugins/privileged-access`.
 */
import { describe, expect, test } from "bun:test";
import {
  worktreeDbScenario,
  type DbExecutor,
} from "@plugins/database/plugins/db-test-fixture/plugins/worktree-db/server/testing";
import type { MainWriteAsk } from "@plugins/infra/plugins/endpoints/core";
import { MAIN_WORKTREE_NAME } from "@plugins/infra/plugins/namespace/core";
import {
  conversationIdKind,
  taskIdKind,
  type ConversationId,
} from "@plugins/tasks/plugins/task-ids/core";
import { eq } from "drizzle-orm";
import { z } from "zod";
import {
  canonicalJson,
  GRANT_REASON_MAX,
  grantStatement,
  statementTime,
  type ApproversChangeStatement,
} from "../../core";
import {
  accountWrite,
  decideAccountWrite,
  openAccountWindows,
} from "./account-write";
import {
  ApprovalRefused,
  approveGrant,
  denyGrant,
  type ApprovePorts,
} from "./approve";
import {
  bootstrapApprover,
  changeApprovers,
  listDeliverableApproverChanges,
} from "./approvers";
import {
  closeConversationGrants,
  closeGrant,
  readGrant,
  requestGrant,
} from "./grants";
import { permissionInfos, raisePermission } from "./levels";
import { decideMainWrite, mainWrite, setEnforce } from "./main-write";
import {
  definePermission,
  type AnyPermission,
  type GrantRecord,
} from "./permissions";
import { _privilegedGrants } from "./tables";
import { bytesToBase64url, statementChallenge } from "./webauthn";

const SITE = { origin: "http://equin.localhost:8700", rpId: "equin.localhost" };
const NOW = new Date("2026-12-08T10:00:00Z");
const utf8 = (t: string) => new TextEncoder().encode(t);
const TASK = taskIdKind.parse("task-1796000000-bbbbbb");

/**
 * A permission another plugin would declare and enforce elsewhere (as
 * box-access does `box.window`): signed, never a click, no token — the grant
 * keeps the assertion. Declared here so the engine is tested through the
 * registry's API alone, naming no real permission but main's own two.
 */
const elsewhere = definePermission({
  id: "test.elsewhere",
  summary: "test",
  level: "signed",
  scope: z.strictObject({
    server: z.string(),
    site: z.string().optional(),
    tier: z.union([z.literal(2), z.literal(3)]),
  }),
  title: (scope) => `Tier ${scope.tier} on ${scope.site ?? scope.server}`,
  subject: (scope) => `run commands on ${scope.site ?? scope.server}`,
  lifetime: { kind: "window", defaultMinutes: 60, maxMinutes: 720 },
  guidance: "test",
  signedScope: (scope, asker) => ({
    server: scope.server,
    ...(scope.site === undefined ? {} : { site: scope.site }),
    tier: scope.tier,
    taskId: asker.taskId,
  }),
  opened: () => "use it",
  afterClose: () => "It is closed.",
});
/** Noted: nobody is asked. */
const noted = definePermission({
  id: "test.noted",
  summary: "test",
  level: "noted",
  scope: z.strictObject({ call: z.string() }),
  title: () => "Noted",
  subject: (scope) => `run ${scope.call}`,
  lifetime: { kind: "call" },
  guidance: "test",
  noteWith: (scope) => `bypass --reason "<reason>" -- ${scope.call}`,
  opened: () => "",
  afterClose: () => "",
});
/** Its level depends on the scope: a click for most, a signature for the sensitive. */
const byScope = definePermission({
  id: "test.by-scope",
  summary: "test",
  level: (scope) => (scope.path.startsWith("~/.ssh") ? "signed" : "approved"),
  scope: z.strictObject({ path: z.string() }),
  title: (scope) => `Write ${scope.path}`,
  subject: (scope) => `write under ${scope.path}`,
  lifetime: { kind: "window", defaultMinutes: 60, maxMinutes: 720 },
  guidance: "test",
  signedScope: (scope) => ({ path: scope.path }),
  opened: () => "write there",
  afterClose: () => "It is closed.",
});
/** Approved by a click, whatever its scope. */
const copyTo = {
  id: "test.approved",
  summary: "test",
  scope: z.strictObject({ path: z.string() }),
  title: (scope: { path: string }) => `Copy to ${scope.path}`,
  subject: (scope: { path: string }) => `copy a file to ${scope.path}`,
  lifetime: { kind: "window", defaultMinutes: 60, maxMinutes: 720 },
  guidance: "test",
  signedScope: (scope: { path: string }) => ({ path: scope.path }),
  opened: () => "copy it",
  afterClose: () => "It is closed.",
} as const;
const approved = definePermission({ ...copyTo, level: "approved" });
/** Applied by the launcher, `~/.ssh` signed: a click may answer it for good. What was made real is kept, and a full record refuses. */
const applied: string[] = [];
let recordFull = false;
const makeReal = (what: string) => {
  if (recordFull) throw new Error("the record cannot be written");
  applied.push(what);
  return Promise.resolve();
};
const launched = definePermission({
  ...copyTo,
  id: "test.launched",
  level: (scope: { path: string }) =>
    scope.path.startsWith("~/.ssh") ? "signed" : "approved",
  atNextStart: {
    open: (g, scope, until) =>
      makeReal(`open ${g.id} ${scope.path} ${until.toISOString()}`),
    closeByUser: (g) => makeReal(`close ${g.id}`),
    always: {
      allow: (g, scope) => makeReal(`always ${g.id} ${scope.path}`),
      opened: () => "write there",
    },
  },
});
/** Noted for some scopes, asked for others. */
const maybeNoted = definePermission({
  id: "test.maybe-noted",
  summary: "test",
  level: (scope) => (scope.call === "safe" ? "noted" : "approved"),
  scope: z.strictObject({ call: z.string() }),
  title: () => "Call",
  subject: (scope) => `run ${scope.call}`,
  lifetime: { kind: "window", defaultMinutes: 60, maxMinutes: 720 },
  guidance: "test",
  signedScope: (scope) => ({ call: scope.call }),
  noteWith: (scope) => `note ${scope.call}`,
  opened: () => "",
  afterClose: () => "",
});
/** One act, done by equin on approval: nothing for the agent to hold. */
const once = definePermission({
  ...copyTo,
  id: "test.once",
  level: "approved",
  verbatim: (scope: { path: string }) => `rm ${scope.path}`,
  lifetime: {
    kind: "once",
    defaultMinutes: 10,
    maxMinutes: 60,
    start: () => Promise.resolve(),
    stop: () => Promise.resolve("not-running"),
  },
});
const DECLARED: readonly AnyPermission[] = [
  mainWrite,
  accountWrite,
  elsewhere,
  noted,
  byScope,
  approved,
  launched,
  maybeNoted,
  once,
];
const permission: ApprovePorts["permission"] = (id) =>
  DECLARED.find((p) => p.id === id) ?? null;

const ask = (over: Partial<MainWriteAsk> = {}): MainWriteAsk => ({
  method: "POST",
  route: "POST /api/thing",
  path: "/api/thing",
  caller: "tool",
  userAgent: "curl/8",
  grantToken: null,
  at: new Date(NOW.getTime() + 60_000),
  ...over,
});

async function requested(
  tx: DbExecutor,
  conv: ConversationId = conversationIdKind.parse("conv-1796000000-aaaaaa"),
): Promise<GrantRecord> {
  const out = await requestGrant(tx, {
    permission: mainWrite,
    scope: {},
    asker: { conversationId: conv, taskId: TASK },
    reason: "restore a config the agent removed",
    minutes: 30,
    now: NOW,
  });
  if (out.kind !== "requested") throw new Error(out.kind);
  return out.grant;
}

/** The statement the browser builds from the grant's row alone, for any permission. */
const statementFor = (g: GrantRecord, issuedAt = NOW) =>
  canonicalJson(grantStatement(g, issuedAt, SITE));

/** Approve with a click and capture the delivered token. */
async function openByClick(tx: DbExecutor, g: GrantRecord): Promise<string> {
  let token = "";
  const out = await approveGrant(
    tx,
    g.id,
    { statement: statementFor(g), proof: { kind: "click" } },
    SITE,
    NOW,
    {
      permission,
      scheduleExpiry: async () => {},
      deliverAlways: async () => {},
      deliver: async (_g, opened) => {
        if (opened.token === null) throw new Error("no token handed");
        token = opened.token;
        return { kind: "delivered" };
      },
    },
  );
  expect(out.kind).toBe("opened");
  return token;
}

/** A real P-256 passkey, registered as main's first approver. */
async function enrol(tx: DbExecutor) {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const publicKey = bytesToBase64url(
    new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey)),
  );
  const rpHash = new Uint8Array(
    await crypto.subtle.digest("SHA-256", utf8(SITE.rpId)),
  );
  const auth = new Uint8Array(37);
  auth.set(rpHash, 0);
  auth[32] = 0x05;
  await bootstrapApprover(
    tx,
    {
      credentialId: "cred-1",
      publicKey,
      label: "Test Mac",
      clientDataJSON: bytesToBase64url(
        utf8(
          JSON.stringify({
            type: "webauthn.create",
            challenge: "x",
            origin: SITE.origin,
          }),
        ),
      ),
      authenticatorData: bytesToBase64url(auth),
    },
    SITE,
    NOW,
  );
  return async (statement: string) => {
    const clientData = utf8(
      JSON.stringify({
        type: "webauthn.get",
        challenge: await statementChallenge(statement),
        origin: SITE.origin,
      }),
    );
    const signed = new Uint8Array(37 + 32);
    signed.set(auth, 0);
    signed.set(
      new Uint8Array(await crypto.subtle.digest("SHA-256", clientData)),
      37,
    );
    const raw = new Uint8Array(
      await crypto.subtle.sign(
        { name: "ECDSA", hash: "SHA-256" },
        pair.privateKey,
        signed,
      ),
    );
    const int = (b: Uint8Array) => {
      let i = 0;
      while (i < 31 && b[i] === 0) i++;
      const v = Array.from(b.subarray(i));
      return (v[0] ?? 0) & 0x80 ? [0, ...v] : v;
    };
    const r = int(raw.subarray(0, 32));
    const s = int(raw.subarray(32));
    const body = [0x02, r.length, ...r, 0x02, s.length, ...s];
    return {
      kind: "passkey" as const,
      credentialId: "cred-1",
      clientDataJSON: bytesToBase64url(clientData),
      authenticatorData: bytesToBase64url(auth),
      signature: bytesToBase64url(new Uint8Array([0x30, body.length, ...body])),
    };
  };
}

const delivered: ApprovePorts = {
  permission,
  scheduleExpiry: async () => {},
  deliverAlways: async () => {},
  deliver: async () => ({ kind: "delivered" as const }),
};

describe("main write gate: no token", () => {
  test("watch mode lists and allows; enforce refuses", async () => {
    await worktreeDbScenario(async (tx) => {
      const seen: unknown[] = [];
      expect(await decideMainWrite(tx, ask(), (e) => seen.push(e))).toEqual({
        kind: "allow",
      });
      expect(seen).toHaveLength(1);
      await setEnforce(tx, true);
      const out = await decideMainWrite(tx, ask(), (e) => seen.push(e));
      expect(out.kind).toBe("refuse");
      expect(seen).toHaveLength(2);
    });
  });
});

describe("main write gate: a window", () => {
  test("request → click approve → the token writes, counted, until released", async () => {
    await worktreeDbScenario(async (tx) => {
      await setEnforce(tx, true);
      const g = await requested(tx);
      const token = await openByClick(tx, g);
      expect(
        await decideMainWrite(tx, ask({ grantToken: token }), () => {}),
      ).toEqual({ kind: "allow" });
      expect((await readGrant(tx, g.id))?.writes).toBe(1);
      expect(
        (await decideMainWrite(tx, ask({ grantToken: "nope" }), () => {})).kind,
      ).toBe("refuse");
      await closeConversationGrants(tx, g.conversationId, "released", NOW);
      const after = await decideMainWrite(
        tx,
        ask({ grantToken: token }),
        () => {},
      );
      expect(after.kind).toBe("refuse");
      expect(after.kind === "refuse" && after.message).toMatch(
        /closed \(released\)/,
      );
    });
  });

  test("an expired window is refused and closed", async () => {
    await worktreeDbScenario(async (tx) => {
      const g = await requested(tx);
      const token = await openByClick(tx, g);
      const late = ask({
        grantToken: token,
        at: new Date(NOW.getTime() + 31 * 60_000),
      });
      expect((await decideMainWrite(tx, late, () => {})).kind).toBe("refuse");
      expect((await readGrant(tx, g.id))?.closeReason).toBe("expired");
    });
  });

  test("a reason longer than one line is refused, saying how long it may be", async () => {
    await worktreeDbScenario(async (tx) => {
      const ask = (reason: string) =>
        requestGrant(tx, {
          permission: mainWrite,
          scope: {},
          asker: {
            conversationId: conversationIdKind.parse("conv-1796000000-aaaaaa"),
            taskId: TASK,
          },
          reason,
          minutes: 30,
          now: NOW,
        });
      const long = await ask("x".repeat(GRANT_REASON_MAX + 1));
      expect(long.kind).toBe("refused");
      expect(long.kind === "refused" && long.message).toContain(
        `at most ${GRANT_REASON_MAX}`,
      );
      expect((await ask("x".repeat(GRANT_REASON_MAX))).kind).toBe("requested");
    });
  });

  test("a second request answers the first", async () => {
    await worktreeDbScenario(async (tx) => {
      const g = await requested(tx);
      const again = await requestGrant(tx, {
        permission: mainWrite,
        scope: {},
        asker: { conversationId: g.conversationId, taskId: TASK },
        reason: "again",
        minutes: undefined,
        now: NOW,
      });
      expect(again.kind === "already" && again.grant.id).toBe(g.id);
    });
  });

  test("a token that could not be delivered closes the window", async () => {
    await worktreeDbScenario(async (tx) => {
      const g = await requested(tx);
      const out = await approveGrant(
        tx,
        g.id,
        { statement: statementFor(g), proof: { kind: "click" } },
        SITE,
        NOW,
        {
          permission,
          scheduleExpiry: async () => {},
          deliverAlways: async () => {},
          deliver: async () => ({ kind: "not-delivered", message: "gone" }),
        },
      );
      expect(out.kind).toBe("not-delivered");
      expect((await readGrant(tx, g.id))?.closeReason).toBe("not-delivered");
    });
  });

  test("deny records the note; a denied request cannot be approved", async () => {
    await worktreeDbScenario(async (tx) => {
      const g = await requested(tx);
      expect((await denyGrant(tx, g.id, " not now ", NOW))?.denyNote).toBe(
        "not now",
      );
      const err = await approveGrant(
        tx,
        g.id,
        { statement: statementFor(g), proof: { kind: "click" } },
        SITE,
        NOW,
        delivered,
      ).then(
        () => null,
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(ApprovalRefused);
    });
  });
});

describe("approval proof", () => {
  test("once a passkey exists a click is refused and its signature opens the window", async () => {
    await worktreeDbScenario(async (tx) => {
      const signer = await enrol(tx);
      const g = await requested(tx);
      const statement = statementFor(g);
      const click = await approveGrant(
        tx,
        g.id,
        { statement, proof: { kind: "click" } },
        SITE,
        NOW,
        delivered,
      ).then(
        () => null,
        (e: unknown) => e,
      );
      expect(click).toBeInstanceOf(ApprovalRefused);
      const out = await approveGrant(
        tx,
        g.id,
        { statement, proof: await signer(statement) },
        SITE,
        NOW,
        delivered,
      );
      expect(out.kind).toBe("opened");
      expect((await readGrant(tx, g.id))?.approval).toBe("passkey");
    });
  });

  test("a statement that is not this request's, or not now, is refused", async () => {
    await worktreeDbScenario(async (tx) => {
      const signer = await enrol(tx);
      const g = await requested(tx);
      const stale = statementFor(g, new Date(NOW.getTime() - 10 * 60_000));
      const tampered = statementFor({ ...g, minutes: 600 });
      for (const statement of [stale, tampered]) {
        const err = await approveGrant(
          tx,
          g.id,
          { statement, proof: await signer(statement) },
          SITE,
          NOW,
          delivered,
        ).then(
          () => null,
          (e: unknown) => e,
        );
        expect(err).toBeInstanceOf(ApprovalRefused);
      }
    });
  });

  test("a second first passkey is refused", async () => {
    await worktreeDbScenario(async (tx) => {
      await enrol(tx);
      const err = await enrol(tx).then(
        () => null,
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(ApprovalRefused);
    });
  });
});

describe("a permission enforced elsewhere (signed, no token)", () => {
  const conv = conversationIdKind.parse("conv-1796000000-dddddd");
  const ask = (
    tx: DbExecutor,
    scope: Record<string, unknown> = {
      server: "srv-1",
      site: "website",
      tier: 2,
    },
  ) =>
    requestGrant(tx, {
      permission: elsewhere,
      scope,
      asker: { conversationId: conv, taskId: TASK },
      reason: "restart the site",
      minutes: 30,
      now: NOW,
    });

  test("the row holds what the permission declared: its words, its level, its scope and what it signs", async () => {
    await worktreeDbScenario(async (tx) => {
      const asked = await ask(tx, { server: "srv-home", tier: 3 });
      if (asked.kind !== "requested") throw new Error(asked.kind);
      expect(asked.grant).toMatchObject({
        permission: "test.elsewhere",
        level: "signed",
        title: "Tier 3 on srv-home",
        subject: "run commands on srv-home",
        scope: { server: "srv-home", tier: 3 },
        signedScope: { server: "srv-home", tier: 3, taskId: TASK },
      });
      // No site key at all: a statement holds no null.
      expect(
        Object.keys(grantStatement(asked.grant, NOW, SITE).scope).sort(),
      ).toEqual(["notAfter", "server", "taskId", "tier"]);
      expect(elsewhere.scopeOf(asked.grant)).toEqual({
        server: "srv-home",
        tier: 3,
      });
      expect(() => mainWrite.scopeOf(asked.grant)).toThrow(/not main.write/);
    });
  });

  test("a scope its schema refuses is never stored", async () => {
    await worktreeDbScenario(async (tx) => {
      for (const scope of [
        { server: "srv-1", tier: 4 },
        { server: "srv-1", tier: 2, extra: "x" },
        {},
      ]) {
        const out = await ask(tx, scope);
        expect(out.kind).toBe("refused");
        expect(out.kind === "refused" && out.message).toContain(
          "not a test.elsewhere scope",
        );
      }
    });
  });

  test("a click never opens one; a passkey does, storing the assertion its verifier checks", async () => {
    await worktreeDbScenario(async (tx) => {
      const asked = await ask(tx);
      if (asked.kind !== "requested") throw new Error(asked.kind);
      const g = asked.grant;
      const statement = statementFor(g);
      // No passkey on main yet: a main window would take a click, this never.
      const click = await approveGrant(
        tx,
        g.id,
        { statement, proof: { kind: "click" } },
        SITE,
        NOW,
        delivered,
      ).then(
        () => null,
        (e: unknown) => e,
      );
      expect(click).toBeInstanceOf(ApprovalRefused);
      const signer = await enrol(tx);
      const proof = await signer(statement);
      let opened: unknown = null;
      const out = await approveGrant(
        tx,
        g.id,
        { statement, proof },
        SITE,
        NOW,
        {
          permission,
          scheduleExpiry: async () => {},
          deliverAlways: async () => {},
          deliver: async (_g, o) => {
            opened = o;
            return { kind: "delivered" };
          },
        },
      );
      expect(out.kind).toBe("opened");
      expect(opened).toMatchObject({ token: null });
      const row = await readGrant(tx, g.id);
      expect(row?.tokenSha256).toBeNull();
      expect(row?.statement).toBe(statement);
      expect(JSON.parse(row?.assertion ?? "{}")).toEqual({
        credentialId: proof.credentialId,
        clientDataJSON: proof.clientDataJSON,
        authenticatorData: proof.authenticatorData,
        signature: proof.signature,
      });
    });
  });

  test("one grant per conversation and permission; a main window beside it; each released by its own permission", async () => {
    await worktreeDbScenario(async (tx) => {
      expect((await ask(tx)).kind).toBe("requested");
      // The same scope, its keys in another order: the one already asked.
      expect(
        (await ask(tx, { tier: 2, site: "website", server: "srv-1" })).kind,
      ).toBe("already");
      const other = await ask(tx, {
        server: "srv-1",
        site: "website",
        tier: 3,
      });
      expect(other.kind).toBe("refused");
      expect(other.kind === "refused" && other.message).toContain(
        'release_permission({ permission: "test.elsewhere" })',
      );
      expect((await requested(tx, conv)).permission).toBe("main.write");
      const released = await closeConversationGrants(
        tx,
        conv,
        "released",
        NOW,
        "test.elsewhere",
      );
      expect(released.map((g) => g.permission)).toEqual(["test.elsewhere"]);
      const rest = await closeConversationGrants(
        tx,
        conv,
        "session-ended",
        NOW,
      );
      expect(rest.map((g) => g.permission)).toEqual(["main.write"]);
    });
  });

  test("a grant whose permission no plugin declares any more cannot be approved", async () => {
    await worktreeDbScenario(async (tx) => {
      const asked = await ask(tx);
      if (asked.kind !== "requested") throw new Error(asked.kind);
      const statement = statementFor(asked.grant);
      const signer = await enrol(tx);
      const err = await approveGrant(
        tx,
        asked.grant.id,
        { statement, proof: await signer(statement) },
        SITE,
        NOW,
        { ...delivered, permission: () => null },
      ).then(
        () => null,
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(ApprovalRefused);
      expect((err as Error).message).toContain("No plugin of this build");
    });
  });
});

describe("levels", () => {
  const asker = {
    conversationId: conversationIdKind.parse("conv-1796000000-ffffff"),
    taskId: TASK,
  };
  test("a noted permission is never asked of the user: the answer is the command that notes it", async () => {
    await worktreeDbScenario(async (tx) => {
      const out = await requestGrant(tx, {
        permission: noted,
        scope: { call: "npx tsc" },
        asker,
        reason: "one file",
        minutes: undefined,
        now: NOW,
      });
      expect(out.kind).toBe("refused");
      expect(out.kind === "refused" && out.message).toContain(
        'bypass --reason "<reason>" -- npx tsc',
      );
    });
  });

  const askFor = (tx: DbExecutor, p: AnyPermission, scope: object) =>
    requestGrant(tx, {
      permission: p,
      scope: scope as Record<string, unknown>,
      asker,
      reason: "write the report",
      minutes: undefined,
      now: NOW,
    });
  const waiting = async (tx: DbExecutor, p: AnyPermission, scope: object) => {
    const out = await askFor(tx, p, scope);
    if (out.kind !== "requested") throw new Error(out.kind);
    return out.grant;
  };
  const click = { kind: "click" as const };
  type Proof = Parameters<typeof approveGrant>[2]["proof"];
  /** The refusal's sentence, or null when it opened. */
  const refusal = async (
    tx: DbExecutor,
    g: GrantRecord,
    proof: Proof,
    ports = delivered,
  ): Promise<string | null> => {
    const err: unknown = await approveGrant(
      tx,
      g.id,
      { statement: statementFor(g), proof },
      SITE,
      NOW,
      ports,
    ).then(
      () => null,
      (e: unknown) => e,
    );
    if (err === null) return null;
    if (!(err instanceof ApprovalRefused)) throw err;
    // A refusal opens nothing.
    expect((await readGrant(tx, g.id))?.state).toBe("requested");
    return err.message;
  };
  const reread = async (tx: DbExecutor, g: GrantRecord) => {
    const row = await readGrant(tx, g.id);
    if (row === null) throw new Error("gone");
    return row;
  };

  test("the level is the permission's, computed from the scope", async () => {
    await worktreeDbScenario(async (tx) => {
      const plain = await waiting(tx, byScope, { path: "~/Downloads/out" });
      expect(plain.level).toBe("approved");
      await closeConversationGrants(tx, asker.conversationId, "released", NOW);
      const sensitive = await waiting(tx, byScope, { path: "~/.ssh/config" });
      expect(sensitive.level).toBe("signed");
      expect(await refusal(tx, sensitive, click)).toContain(
        "opens only with a passkey's signature",
      );
    });
  });

  for (const withPasskey of [false, true])
    test(`an approved request opens on a click, main holding ${withPasskey ? "a" : "no"} passkey`, async () => {
      await worktreeDbScenario(async (tx) => {
        if (withPasskey) await enrol(tx);
        const g = await waiting(tx, approved, { path: "~/Downloads" });
        const told: unknown[] = [];
        expect(
          await refusal(tx, g, click, {
            ...delivered,
            deliver: async (_g, o) => {
              told.push(o);
              return { kind: "delivered" };
            },
          }),
        ).toBeNull();
        expect(told).toMatchObject([{ token: null }]);
        expect(await reread(tx, g)).toMatchObject({
          state: "open",
          level: "approved",
          approval: "click",
          assertion: null,
          tokenSha256: null,
          approverCredentialId: null,
          statement: statementFor(g),
        });
      });
    });

  test("Always allow closes the request answered, with nothing left open", async () => {
    await worktreeDbScenario(async (tx) => {
      applied.length = 0;
      const told: string[] = [];
      const g = await waiting(tx, launched, { path: "~/Downloads" });
      const out = await approveGrant(
        tx,
        g.id,
        {
          statement: statementFor(g),
          proof: { kind: "click", always: true },
        },
        SITE,
        NOW,
        {
          permission,
          scheduleExpiry: async () => {},
          deliver: () => Promise.reject(new Error("nothing to hold")),
          deliverAlways: (row) => {
            told.push(row.id);
            return Promise.resolve();
          },
        },
      );
      expect(out).toEqual({ kind: "always" });
      expect(applied).toEqual([`always ${g.id} ~/Downloads`]);
      expect(told).toEqual([g.id]);
      expect(await reread(tx, g)).toMatchObject({
        state: "closed",
        closeReason: "always",
        approval: "click",
        decidedAt: NOW,
        closedAt: NOW,
      });
    });
  });

  test("Always allow is refused where it is not offered: another permission, a signed scope, a raised one", async () => {
    await worktreeDbScenario(async (tx) => {
      applied.length = 0;
      const always = { kind: "click" as const, always: true as const };
      const plain = await waiting(tx, approved, { path: "~/Downloads" });
      expect(await refusal(tx, plain, always)).toContain(
        "cannot be allowed for good",
      );
      const keys = await waiting(tx, launched, { path: "~/.ssh" });
      expect(keys.level).toBe("signed");
      expect(await refusal(tx, keys, always)).not.toBeNull();
      await closeConversationGrants(tx, asker.conversationId, "released", NOW);
      const g = await waiting(tx, launched, { path: "~/Downloads" });
      await raisePermission(tx, launched, "signed", NOW);
      expect(await refusal(tx, await reread(tx, g), always)).not.toBeNull();
      expect(applied).toEqual([]);
    });
  });

  test("a launcher-applied grant is real before its agent is told, and one that cannot be made real closes", async () => {
    await worktreeDbScenario(async (tx) => {
      applied.length = 0;
      recordFull = true;
      try {
        for (const proof of [click, { ...click, always: true as const }]) {
          const lost = await waiting(tx, launched, { path: "~/Downloads" });
          await expect(refusal(tx, lost, proof)).rejects.toThrow(
            /cannot be written/,
          );
          expect(await reread(tx, lost)).toMatchObject({
            state: "closed",
            closeReason: "not-delivered",
          });
        }
      } finally {
        recordFull = false;
      }
      const g = await waiting(tx, launched, { path: "~/Downloads" });
      let realWhenTold = 0;
      expect(
        await refusal(tx, g, click, {
          ...delivered,
          deliver: () => {
            realWhenTold = applied.length;
            return Promise.resolve({ kind: "delivered" });
          },
        }),
      ).toBeNull();
      expect(realWhenTold).toBe(1);
      expect(applied[0]).toStartWith(`open ${g.id} ~/Downloads `);
    });
  });

  test("a passkey proof does not open an approved request, and a click binds what was shown", async () => {
    await worktreeDbScenario(async (tx) => {
      const sign = await enrol(tx);
      const g = await waiting(tx, approved, { path: "~/Downloads" });
      expect(await refusal(tx, g, await sign(statementFor(g)))).toContain(
        "approved by a click",
      );
      const other = await approveGrant(
        tx,
        g.id,
        { statement: statementFor({ ...g, minutes: 600 }), proof: click },
        SITE,
        NOW,
        delivered,
      ).then(
        () => null,
        (e: unknown) => e,
      );
      expect(other).toBeInstanceOf(ApprovalRefused);
    });
  });

  test("raised by the user: the waiting request and the next ones take Touch ID, until the raise is taken back", async () => {
    await worktreeDbScenario(async (tx) => {
      const sign = await enrol(tx);
      const g = await waiting(tx, approved, { path: "~/Downloads" });
      expect(await raisePermission(tx, approved, "signed", NOW)).toEqual({
        kind: "changed",
      });
      const moved = await reread(tx, g);
      expect(moved.level).toBe("signed");
      expect(await refusal(tx, moved, click)).toContain(
        "opens only with a passkey's signature",
      );
      expect(
        await refusal(tx, moved, await sign(statementFor(moved))),
      ).toBeNull();
      expect((await reread(tx, g)).assertion).not.toBeNull();
      await closeConversationGrants(tx, asker.conversationId, "released", NOW);

      const next = await waiting(tx, approved, { path: "~/Downloads" });
      expect(next.level).toBe("signed");
      await closeConversationGrants(tx, asker.conversationId, "released", NOW);

      await raisePermission(tx, approved, null, NOW);
      const back = await waiting(tx, approved, { path: "~/Downloads" });
      expect(back.level).toBe("approved");
    });
  });

  test("a request still marked approved is refused a click once its permission is signed", async () => {
    await worktreeDbScenario(async (tx) => {
      const g = await waiting(tx, approved, { path: "~/Downloads" });
      // A newer build declares it signed.
      const now = definePermission({ ...copyTo, level: "signed" });
      expect(
        await refusal(tx, g, click, { ...delivered, permission: () => now }),
      ).toContain("no longer approved by a click");
      // Asked just as the user raised it: the raise did not see the row.
      await raisePermission(tx, approved, "signed", NOW);
      const raced = await tx
        .update(_privilegedGrants)
        .set({ level: "approved" })
        .where(eq(_privilegedGrants.permission, approved.id))
        .returning();
      expect(await refusal(tx, raced[0]!, click)).toContain(
        "no longer approved by a click",
      );
    });
  });

  test("no click opens the permissions main declares signed, whatever the row says", async () => {
    await worktreeDbScenario(async (tx) => {
      const account = await requestedAccount(tx);
      const box = await waiting(tx, elsewhere, { server: "srv-1", tier: 3 });
      // With no passkey on main: only main.write's own fallback takes a click.
      for (const g of [account, box])
        expect(await refusal(tx, g, click)).toBe(
          `To ${g.subject} opens only with a passkey's signature (Touch ID or the Mac password).`,
        );
      await enrol(tx);
      const main = await requested(tx, asker.conversationId);
      expect(await refusal(tx, main, click)).toBe(
        "Main has an approver passkey: approve with it, not a click.",
      );
      for (const g of [account, box])
        expect(await refusal(tx, g, click)).toContain(
          "opens only with a passkey's signature",
        );
      // Even a row turned approved by hand.
      await tx.update(_privilegedGrants).set({ level: "approved" });
      for (const g of [account, box, main])
        expect(await refusal(tx, g, click)).toContain(
          "no longer approved by a click",
        );
    });
  });

  test("a raise still holds once a newer build may note the permission, and can be taken back", async () => {
    await worktreeDbScenario(async (tx) => {
      await raisePermission(tx, approved, "signed", NOW);
      const later = definePermission({
        ...copyTo,
        level: (scope: { path: string }) =>
          scope.path === "~/safe" ? "noted" : "approved",
        noteWith: () => "note it",
      });
      expect((await waiting(tx, later, { path: "~/x" })).level).toBe("signed");
      const [info] = await permissionInfos(tx, [later]);
      expect(info).toMatchObject({ raised: "signed", raisable: false });
      expect((await raisePermission(tx, later, null, NOW)).kind).toBe(
        "changed",
      );
      expect((await permissionInfos(tx, [later]))[0]?.raised).toBeNull();
    });
  });

  test("only a permission a click may approve can be raised", async () => {
    await worktreeDbScenario(async (tx) => {
      for (const p of [mainWrite, accountWrite, elsewhere, noted, maybeNoted])
        expect((await raisePermission(tx, p, "signed", NOW)).kind).toBe(
          "refused",
        );
      await raisePermission(tx, byScope, "signed", NOW);
      const infos = await permissionInfos(tx, DECLARED);
      expect(
        infos.map((i) => [i.id, i.declared, i.raised, i.raisable]),
      ).toEqual([
        ["main.write", "signed", null, false],
        ["account.write", "signed", null, false],
        ["test.elsewhere", "signed", null, false],
        ["test.noted", "noted", null, false],
        ["test.by-scope", "by-scope", "signed", true],
        ["test.approved", "approved", null, true],
        ["test.launched", "by-scope", null, true],
        ["test.maybe-noted", "by-scope", null, false],
        ["test.once", "approved", null, true],
      ]);
      expect(
        infos.filter((i) => i.clickWhileNoPasskey).map((i) => i.id),
      ).toEqual(["main.write"]);
      expect(infos.filter((i) => i.always).map((i) => i.id)).toEqual([
        "test.launched",
      ]);
    });
  });

  test("a level's needs are checked by tsc, its id when it is declared", () => {
    const base = {
      summary: "s",
      scope: z.strictObject({}),
      title: () => "t",
      subject: () => "s",
      lifetime: { kind: "call" as const },
      guidance: "g",
      opened: () => "",
      afterClose: () => "",
    };
    const signedScope = () => ({});
    const level = (): "noted" | "signed" => "signed";
    expect(() =>
      definePermission({
        ...base,
        id: "NoDot",
        level: "approved",
        signedScope,
      }),
    ).toThrow(/not a permission id/);
    // @ts-expect-error signed, and signs nothing
    definePermission({ ...base, id: "a.signed", level: "signed" });
    // @ts-expect-error approved, so the user may raise it: says what it would sign
    definePermission({ ...base, id: "a.approved", level: "approved" });
    // @ts-expect-error noted, with no command to note it with
    definePermission({ ...base, id: "a.noted", level: "noted" });
    // @ts-expect-error may answer noted, with no command to note it with
    definePermission({ ...base, id: "a.maybe", level, signedScope });
    definePermission({
      ...base,
      id: "a.click",
      level: "approved",
      signedScope,
      // @ts-expect-error a click fallback only means something on a signed one
      signedFallback: "click-while-no-passkey",
    });
  });
});

const CHECKOUT = "att-1796000000-cccccc";

async function requestedAccount(
  tx: DbExecutor,
  conv: ConversationId = conversationIdKind.parse("conv-1796000000-aaaaaa"),
): Promise<GrantRecord> {
  const out = await requestGrant(tx, {
    permission: accountWrite,
    scope: { checkout: CHECKOUT, providerId: "google" },
    asker: { conversationId: conv, taskId: TASK },
    reason: "Done all on 3 Inbox threads, to see the archive reach Gmail",
    minutes: 60,
    now: NOW,
  });
  if (out.kind !== "requested") throw new Error(out.kind);
  return out.grant;
}

const accountStatement = statementFor;

type Signer = Awaited<ReturnType<typeof enrol>>;

async function openAccount(tx: DbExecutor, g: GrantRecord, sign: Signer) {
  const opened: unknown[] = [];
  const statement = accountStatement(g);
  const out = await approveGrant(
    tx,
    g.id,
    { statement, proof: await sign(statement) },
    SITE,
    NOW,
    {
      permission,
      scheduleExpiry: async () => {},
      deliverAlways: async () => {},
      deliver: async (_g, o) => {
        opened.push(o);
        return { kind: "delivered" };
      },
    },
  );
  expect(out.kind).toBe("opened");
  // An account window hands nothing out: central asks main by checkout.
  expect(opened).toMatchObject([{ token: null }]);
  const row = await readGrant(tx, g.id);
  expect(row?.tokenSha256).toBeNull();
  expect(row?.assertion).not.toBeNull();
}

const write = (
  over: Partial<Parameters<typeof decideAccountWrite>[1]> = {},
) => ({
  checkout: CHECKOUT,
  providerId: "google",
  what: "POST threads.modify 18c0",
  at: new Date(NOW.getTime() + 60_000),
  ...over,
});

describe("account windows (account.write)", () => {
  test("no window: a checkout's write is refused, naming how to ask", async () => {
    await worktreeDbScenario(async (tx) => {
      const out = await decideAccountWrite(tx, write());
      expect(out.answer.kind).toBe("refuse");
      expect(out.answer.kind === "refuse" && out.answer.message).toMatch(
        /request_permission\(\{ permission: "account.write"/,
      );
    });
  });

  test("an open window admits its checkout's writes to its account, each counted and audited", async () => {
    await worktreeDbScenario(async (tx) => {
      const g = await requestedAccount(tx);
      expect((await decideAccountWrite(tx, write())).answer.kind).toBe(
        "refuse",
      );
      await openAccount(tx, g, await enrol(tx));
      const out = await decideAccountWrite(tx, write());
      expect(out.answer).toMatchObject({ kind: "allow", grantId: g.id });
      expect((await readGrant(tx, g.id))?.writes).toBe(1);
      // Another checkout, another account: not this window.
      for (const other of [
        write({ checkout: "att-1796000000-dddddd" }),
        write({ providerId: "notion" }),
      ])
        expect((await decideAccountWrite(tx, other)).answer.kind).toBe(
          "refuse",
        );
      expect((await readGrant(tx, g.id))?.writes).toBe(1);
      const listed = await openAccountWindows(tx, CHECKOUT, NOW);
      expect(listed.windows.map((w) => [w.grantId, w.writes])).toEqual([
        [g.id, 1],
      ]);
      // A main.write token lookup never finds an account window.
      expect(
        (await decideMainWrite(tx, ask({ grantToken: "" }), () => {})).kind,
      ).toBe("refuse");
    });
  });

  test("released, expired: refused again", async () => {
    await worktreeDbScenario(async (tx) => {
      const sign = await enrol(tx);
      const g = await requestedAccount(tx);
      await openAccount(tx, g, sign);
      const late = await decideAccountWrite(
        tx,
        write({ at: new Date(NOW.getTime() + 61 * 60_000) }),
      );
      expect(late.answer.kind).toBe("refuse");
      expect(late.changed?.closeReason).toBe("expired");

      const g2 = await requestedAccount(
        tx,
        conversationIdKind.parse("conv-1796000000-eeeeee"),
      );
      await openAccount(tx, g2, sign);
      const closed = await closeConversationGrants(
        tx,
        g2.conversationId,
        "released",
        NOW,
        "account.write",
      );
      expect(closed.map((c) => c.id)).toEqual([g2.id]);
      expect((await decideAccountWrite(tx, write())).answer.kind).toBe(
        "refuse",
      );
      expect((await openAccountWindows(tx, CHECKOUT, NOW)).windows).toEqual([]);
    });
  });

  test("a conversation holds one main window and one account window; a release closes only its kind", async () => {
    await worktreeDbScenario(async (tx) => {
      const main = await requested(tx);
      const account = await requestedAccount(tx);
      expect(account.id).not.toBe(main.id);
      await closeConversationGrants(
        tx,
        main.conversationId,
        "released",
        NOW,
        "account.write",
      );
      expect((await readGrant(tx, main.id))?.state).toBe("requested");
      expect((await readGrant(tx, account.id))?.state).toBe("closed");
    });
  });

  test("the statement built from the stored row is the bytes the per-kind code signed", async () => {
    await worktreeDbScenario(async (tx) => {
      // Through the database (signed_scope is jsonb): asked, read back, built.
      const asked = await requestedAccount(tx);
      const row = await readGrant(tx, asked.id);
      if (row === null) throw new Error("gone");
      expect(statementFor(row)).toBe(
        `{"expiresAt":"2026-12-08T11:00:00Z","grantId":"${row.id}","issuedAt":"2026-12-08T10:00:00Z","kind":"account.write","origin":"http://equin.localhost:8700","reason":"Done all on 3 Inbox threads, to see the archive reach Gmail","requestedBy":{"conversationId":"conv-1796000000-aaaaaa","taskId":"task-1796000000-bbbbbb"},"rpId":"equin.localhost","scope":{"checkout":"att-1796000000-cccccc","notAfter":"2026-12-08T11:00:00Z","providerId":"google"},"uses":"window","v":1}`,
      );
      const main = await readGrant(
        tx,
        (
          await requested(
            tx,
            conversationIdKind.parse("conv-1796000000-eeeeee"),
          )
        ).id,
      );
      if (main === null) throw new Error("gone");
      expect(statementFor(main)).toBe(
        `{"expiresAt":"2026-12-08T10:30:00Z","grantId":"${main.id}","issuedAt":"2026-12-08T10:00:00Z","kind":"main.write","origin":"http://equin.localhost:8700","reason":"restore a config the agent removed","requestedBy":{"conversationId":"conv-1796000000-eeeeee","taskId":"task-1796000000-bbbbbb"},"rpId":"equin.localhost","scope":{"conversationId":"conv-1796000000-eeeeee","notAfter":"2026-12-08T10:30:00Z"},"uses":"window","v":1}`,
      );
    });
  });

  test("a click never opens one", async () => {
    await worktreeDbScenario(async (tx) => {
      const g = await requestedAccount(tx);
      const err = await approveGrant(
        tx,
        g.id,
        { statement: accountStatement(g), proof: { kind: "click" } },
        SITE,
        NOW,
        delivered,
      ).then(
        () => null,
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(ApprovalRefused);
      expect((await readGrant(tx, g.id))?.state).toBe("requested");
    });
  });

  test("a statement for another kind, checkout or account is refused", async () => {
    await worktreeDbScenario(async (tx) => {
      const sign = await enrol(tx);
      const g = await requestedAccount(tx);
      const signed = { checkout: CHECKOUT, providerId: "google" };
      expect(g.signedScope).toEqual(signed);
      const wrong = [
        { ...g, permission: "main.write" },
        {
          ...g,
          permission: "main.write",
          signedScope: { conversationId: g.conversationId },
        },
        { ...g, signedScope: { ...signed, checkout: "att-1796000000-dddddd" } },
        { ...g, signedScope: { ...signed, providerId: "notion" } },
        { ...g, signedScope: { ...signed, extra: "x" } },
        { ...g, signedScope: { checkout: CHECKOUT } },
      ].map((other) => statementFor(other));
      for (const statement of wrong) {
        const err = await approveGrant(
          tx,
          g.id,
          { statement, proof: await sign(statement) },
          SITE,
          NOW,
          delivered,
        ).then(
          () => null,
          (e: unknown) => e,
        );
        expect(err).toBeInstanceOf(ApprovalRefused);
      }
    });
  });

  test("main is no checkout an account window opens for", async () => {
    await worktreeDbScenario(async (tx) => {
      const out = await requestGrant(tx, {
        permission: accountWrite,
        scope: { checkout: MAIN_WORKTREE_NAME, providerId: "google" },
        asker: {
          conversationId: conversationIdKind.parse("conv-1796000000-aaaaaa"),
          taskId: TASK,
        },
        reason: "x",
        minutes: undefined,
        now: NOW,
      });
      expect(out.kind).toBe("refused");
    });
  });
});

describe("a permission whose act is done once", () => {
  const conversationId = conversationIdKind.parse("conv-1796000000-aaaaaa");
  async function opened(tx: DbExecutor) {
    const out = await requestGrant(tx, {
      permission: once,
      scope: { path: "~/x" },
      asker: { conversationId, taskId: TASK },
      reason: "x",
      minutes: undefined,
      now: NOW,
    });
    if (out.kind !== "requested") throw new Error(out.kind);
    const expiries: string[] = [];
    await approveGrant(
      tx,
      out.grant.id,
      { statement: statementFor(out.grant), proof: { kind: "click" } },
      SITE,
      NOW,
      {
        permission,
        scheduleExpiry: async (g) => void expiries.push(g.id),
        deliver: async () => ({ kind: "delivered" }),
        deliverAlways: async () => {},
      },
    );
    return { grant: out.grant, expiries };
  }

  test("asked with the exact text, signed as one use, its length the act's limit", async () => {
    await worktreeDbScenario(async (tx) => {
      const { grant, expiries } = await opened(tx);
      expect(grant).toMatchObject({
        uses: "once",
        verbatim: "rm ~/x",
        minutes: 10,
        result: null,
      });
      expect(JSON.parse(statementFor(grant))).toMatchObject({ uses: "once" });
      // Nothing closes it under its act.
      expect(expiries).toEqual([]);
    });
  });

  test("the session ending or a hand-back leaves the running act its grant", async () => {
    await worktreeDbScenario(async (tx) => {
      const { grant } = await opened(tx);
      for (const why of ["session-ended", "released"] as const)
        expect(
          await closeConversationGrants(tx, conversationId, why, NOW),
        ).toEqual([]);
      expect((await readGrant(tx, grant.id))?.state).toBe("open");
    });
  });

  test("its first end closes it with what came of it; a later end changes nothing", async () => {
    await worktreeDbScenario(async (tx) => {
      const { grant } = await opened(tx);
      const first = await closeGrant(tx, grant.id, "used", NOW, "done");
      expect(first).toMatchObject({ closeReason: "used", result: "done" });
      expect(await closeGrant(tx, grant.id, "user", NOW, "again")).toBeNull();
      expect((await readGrant(tx, grant.id))?.result).toBe("done");
    });
  });

  test("a waiting one closes with its session", async () => {
    await worktreeDbScenario(async (tx) => {
      const out = await requestGrant(tx, {
        permission: once,
        scope: { path: "~/x" },
        asker: { conversationId, taskId: TASK },
        reason: "x",
        minutes: undefined,
        now: NOW,
      });
      expect(out.kind).toBe("requested");
      const closed = await closeConversationGrants(
        tx,
        conversationId,
        "session-ended",
        NOW,
      );
      expect(closed).toHaveLength(1);
    });
  });
});

describe("approver changes", () => {
  /** A second passkey's registration, and the approvers.change adding it. */
  async function addition(
    ttlMs: number,
    over: { nonce?: string; issuedAt?: Date; credentialId?: string } = {},
  ) {
    const pair = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"],
    );
    const publicKey = bytesToBase64url(
      new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey)),
    );
    const auth = new Uint8Array(37);
    auth.set(
      new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(SITE.rpId))),
      0,
    );
    auth[32] = 0x05;
    const statement: ApproversChangeStatement = {
      v: 1,
      kind: "approvers.change",
      uses: "once",
      grantId: over.nonce ?? `nonce-${"ab".repeat(16)}`,
      issuedAt: statementTime(over.issuedAt ?? NOW),
      expiresAt: statementTime(
        new Date((over.issuedAt ?? NOW).getTime() + ttlMs),
      ),
      ...SITE,
      reason: "add the recovery passkey",
      scope: {
        add: {
          credentialId: over.credentialId ?? "cred-2",
          publicKey,
          role: "recovery",
        },
      },
    };
    return {
      statement: canonicalJson(statement),
      added: {
        label: "Proton Pass",
        clientDataJSON: bytesToBase64url(
          utf8(
            JSON.stringify({
              type: "webauthn.create",
              challenge: "x",
              origin: SITE.origin,
            }),
          ),
        ),
        authenticatorData: bytesToBase64url(auth),
      },
    };
  }

  test("an applied change is stored as signed, for the boxes, until it expires", async () => {
    await worktreeDbScenario(async (tx) => {
      const sign = await enrol(tx);
      const { statement, added } = await addition(60 * 60_000);
      const proof = await sign(statement);
      await changeApprovers(tx, { statement, added, proof }, SITE, NOW);
      const deliverable = await listDeliverableApproverChanges(tx, NOW);
      expect(deliverable).toEqual([
        {
          nonce: `nonce-${"ab".repeat(16)}`,
          issuedAt: NOW,
          expiresAt: new Date(NOW.getTime() + 60 * 60_000),
          auth: {
            statement,
            credentialId: proof.credentialId,
            clientDataJSON: proof.clientDataJSON,
            authenticatorData: proof.authenticatorData,
            signature: proof.signature,
          },
        },
      ]);
      expect(
        await listDeliverableApproverChanges(
          tx,
          new Date(NOW.getTime() + 60 * 60_000),
        ),
      ).toEqual([]);
    });
  });

  test("a change valid longer than a box would take is refused", async () => {
    await worktreeDbScenario(async (tx) => {
      const sign = await enrol(tx);
      const { statement, added } = await addition(2 * 60 * 60_000);
      const err = await changeApprovers(
        tx,
        { statement, added, proof: await sign(statement) },
        SITE,
        NOW,
      ).then(
        () => null,
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(ApprovalRefused);
      expect((err as Error).message).toContain("valid longer than 60 min");
    });
  });

  const refusal = (p: Promise<void>) =>
    p.then(
      () => null,
      (e: unknown) => e,
    );

  test("a change signed before one already applied is refused (the boxes apply in issue order)", async () => {
    await worktreeDbScenario(async (tx) => {
      const sign = await enrol(tx);
      const later = await addition(60 * 60_000, {
        issuedAt: new Date(NOW.getTime() + 60_000),
      });
      await changeApprovers(
        tx,
        { ...later, proof: await sign(later.statement) },
        SITE,
        new Date(NOW.getTime() + 60_000),
      );
      const earlier = await addition(60 * 60_000, {
        nonce: `nonce-${"cd".repeat(16)}`,
        credentialId: "cred-3",
      });
      const err = await refusal(
        changeApprovers(
          tx,
          { ...earlier, proof: await sign(earlier.statement) },
          SITE,
          new Date(NOW.getTime() + 60_000),
        ),
      );
      expect(err).toBeInstanceOf(ApprovalRefused);
      expect((err as Error).message).toContain("check this computer's clock");
    });
  });

  test("adding a passkey main already holds is refused", async () => {
    await worktreeDbScenario(async (tx) => {
      const sign = await enrol(tx);
      const dup = await addition(60 * 60_000, { credentialId: "cred-1" });
      const err = await refusal(
        changeApprovers(
          tx,
          { ...dup, proof: await sign(dup.statement) },
          SITE,
          NOW,
        ),
      );
      expect(err).toBeInstanceOf(ApprovalRefused);
      expect((err as Error).message).toContain("already an approver");
    });
  });
});
