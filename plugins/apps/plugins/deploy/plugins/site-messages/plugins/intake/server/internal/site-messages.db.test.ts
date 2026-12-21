/**
 * Real-Postgres suite for the intake: a message through the classifier, the
 * rate limiter and the notify job, then the spam sweep. Runs the real
 * migration chain on a throwaway database (db-test-fixture).
 */
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { eq } from "drizzle-orm";
import { type TestDb } from "@plugins/database/plugins/db-test-fixture/server/testing";
import { createMigratedTestDb } from "@plugins/database/plugins/db-test-fixture/plugins/migrated/server/testing";
import { sweepExpired } from "@plugins/infra/plugins/retention/server/testing";
import type {
  ResendEmail,
  ResendSendResult,
} from "@plugins/integrations/plugins/resend/server";
import { CANARY_SUBJECT_PREFIX } from "../../core/internal/mail-send";
import {
  MAIL_CHECKS_PER_DAY_MAX,
  siteMailSendIdKind,
  SPAM_RETENTION_DAYS,
  canarySendIdOfSubject,
  SiteMessageBodySchema,
  siteMessageIdKind,
  type SiteMessageId,
} from "../../core";
import {
  CONFIRM_PER_ADDRESS_CAP,
  confirmSiteMessage,
  type ConfirmDeps,
} from "./confirm";
import { recordSiteMessage, type IntakeContext } from "./intake";
import { DAILY_EMAIL_CAP, notifySiteMessage, type NotifyDeps } from "./notify";
import { SPAM_ONLY } from "./retention";
import {
  checkSiteMail,
  mailCheckAskDecision,
  type MailCheckDeps,
} from "./mail-sends";
import { handleResendEvent } from "./resend-events";
import { svixSignature } from "./svix";
import { siteMailSends, siteMessages } from "./tables";

const CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
const NOW = new Date("2026-10-24T12:00:00Z");

let t: TestDb;
let enqueued: SiteMessageId[];

beforeAll(async () => {
  t = await createMigratedTestDb({ prefix: "site_messages_test" });
});

afterAll(async () => {
  await t.drop();
});

beforeEach(async () => {
  await t.db.delete(siteMessages);
  await t.db.delete(siteMailSends);
  enqueued = [];
});

function body(over: Record<string, unknown> = {}) {
  // Decode exactly as the route does, so the schema's guards are under test.
  return SiteMessageBodySchema.parse({
    message: "  Hello there  ",
    replyTo: "visitor@example.com",
    honeypot: "",
    elapsedMs: 15_000,
    host: "equin.ai",
    page: "/?utm_source=x",
    ...over,
  });
}

function send(
  over: Record<string, unknown> = {},
  ctx: Partial<IntakeContext> = {},
) {
  return recordSiteMessage(
    t.db,
    body(over),
    { ip: "203.0.113.7", userAgent: CHROME, now: NOW, ...ctx },
    async (id) => {
      enqueued.push(id);
    },
  );
}

async function rows() {
  return t.db.select().from(siteMessages).orderBy(siteMessages.createdAt);
}

describe("intake", () => {
  test("an accepted message is stored trimmed, its notification queued", async () => {
    expect(await send()).toEqual({ kind: "sent" });
    const [row] = await rows();
    expect(row).toMatchObject({
      message: "Hello there",
      replyTo: "visitor@example.com",
      page: "/",
      verdict: "accepted",
      spamReason: null,
      notifyState: "pending",
      confirmState: "pending",
    });
    expect(row!.ipHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row!.ipHash).not.toContain("203.0.113.7");
    expect(enqueued).toEqual([row!.id]);
  });

  test("spam is stored with its reason, answered sent, never queued", async () => {
    expect(await send({ honeypot: "http://x" })).toEqual({ kind: "sent" });
    expect(await send({ elapsedMs: 500 }, { ip: "203.0.113.8" })).toEqual({
      kind: "sent",
    });
    expect(await send({}, { ip: "203.0.113.9", userAgent: "curl/8" })).toEqual({
      kind: "sent",
    });
    expect(
      (await rows()).map((r) => [
        r.verdict,
        r.spamReason,
        r.notifyState,
        r.confirmState,
      ]),
    ).toEqual([
      ["spam", "honeypot", "skipped", "skipped"],
      ["spam", "too-fast", "skipped", "skipped"],
      ["spam", "bot-user-agent", "skipped", "skipped"],
    ]);
    expect(enqueued).toEqual([]);
  });

  test("a fourth message in ten minutes is refused and not stored", async () => {
    for (const minute of [0, 1, 2]) {
      expect(
        await send({}, { now: new Date(NOW.getTime() + minute * 60_000) }),
      ).toEqual({ kind: "sent" });
    }
    expect(
      await send({}, { now: new Date(NOW.getTime() + 3 * 60_000) }),
    ).toEqual({ kind: "rate-limited", retryAfterS: 7 * 60 });
    expect(await rows()).toHaveLength(3);
    // Another visitor is not affected.
    expect(await send({}, { ip: "198.51.100.1" })).toEqual({ kind: "sent" });
  });
});

describe("notify", () => {
  function deps(over: Partial<NotifyDeps> = {}): NotifyDeps & {
    sent: ResendEmail[];
  } {
    const sent: ResendEmail[] = [];
    return {
      apiKey: { kind: "set", value: "re_test" },
      to: "hello@equin.ai",
      send: async (_key, email): Promise<ResendSendResult> => {
        sent.push(email);
        return { ok: true, id: `email-${sent.length}` };
      },
      attempt: 1,
      maxAttempts: 5,
      now: NOW,
      sent,
      ...over,
    };
  }

  async function accepted(): Promise<SiteMessageId> {
    await send({}, { ip: `192.0.2.${enqueued.length + 1}` });
    return enqueued.at(-1)!;
  }

  test("without a key, the message is not-configured and nothing throws", async () => {
    const id = await accepted();
    const d = deps({ apiKey: { kind: "unset" } });
    expect(await notifySiteMessage(t.db, id, d)).toEqual({
      kind: "not-configured",
    });
    expect(d.sent).toEqual([]);
    const [row] = await t.db
      .select()
      .from(siteMessages)
      .where(eq(siteMessages.id, id));
    expect(row!.notifyState).toBe("not-configured");
  });

  test("with a key, it emails the site's address, reply-to the visitor", async () => {
    const id = await accepted();
    const d = deps();
    const outcome = await notifySiteMessage(t.db, id, d);
    expect(outcome).toEqual({ kind: "sent", providerId: "email-1", held: 0 });
    expect(d.sent[0]).toMatchObject({
      from: "equin <noreply@equin.ai>",
      to: "hello@equin.ai",
      replyTo: "visitor@example.com",
      subject: "Website message from visitor@example.com",
    });
    expect(d.sent[0]!.text).toContain("Hello there");
    expect(d.sent[0]!.text).toContain("https://equin.ai/");
    const [row] = await t.db
      .select()
      .from(siteMessages)
      .where(eq(siteMessages.id, id));
    expect(row).toMatchObject({ notifyState: "sent", notifyError: null });
    // Its send is recorded, and tagged with the row's id.
    const sends = await t.db.select().from(siteMailSends);
    expect(sends).toHaveLength(1);
    expect(sends[0]).toMatchObject({
      purpose: "notify",
      messageId: id,
      sendState: "sent",
      emailId: "email-1",
      delivery: null,
    });
    expect(d.sent[0]!.tags).toEqual([
      { name: "equin_send", value: sends[0]!.id },
    ]);
    // Settled: a second run does nothing.
    expect(await notifySiteMessage(t.db, id, d)).toEqual({
      kind: "nothing-to-do",
    });
  });

  test("a refused send records the error and throws; the last attempt records failed", async () => {
    const id = await accepted();
    const refusing = deps({
      send: async () => ({
        ok: false,
        status: 403,
        error: "domain not verified",
      }),
    });
    await expect(notifySiteMessage(t.db, id, refusing)).rejects.toThrow(
      /domain not verified/,
    );
    let [row] = await t.db
      .select()
      .from(siteMessages)
      .where(eq(siteMessages.id, id));
    expect(row).toMatchObject({
      notifyState: "pending",
      notifyError: "Resend answered 403: domain not verified",
    });
    await expect(
      notifySiteMessage(t.db, id, { ...refusing, attempt: 5 }),
    ).rejects.toBeInstanceOf(Error);
    [row] = await t.db
      .select()
      .from(siteMessages)
      .where(eq(siteMessages.id, id));
    expect(row!.notifyState).toBe("failed");
    // One send row across the retries, settled failed with the error.
    const sends = await t.db.select().from(siteMailSends);
    expect(sends).toHaveLength(1);
    expect(sends[0]).toMatchObject({
      purpose: "notify",
      messageId: id,
      sendState: "failed",
      sendError: "Resend answered 403: domain not verified",
      emailId: null,
    });
  });

  test("without a key no send is recorded", async () => {
    const id = await accepted();
    await notifySiteMessage(t.db, id, deps({ apiKey: { kind: "unset" } }));
    expect(await t.db.select().from(siteMailSends)).toEqual([]);
  });

  test("past the daily cap a message is held, and the next email counts it", async () => {
    // The cap already spent today.
    await t.db.insert(siteMessages).values(
      Array.from({ length: DAILY_EMAIL_CAP }, (_, i) => ({
        id: siteMessageIdKind.mint(),
        createdAt: new Date(NOW.getTime() - 60 * 60_000),
        message: "earlier",
        replyTo: "a@example.com",
        host: "equin.ai",
        page: "/",
        ipHash: "h",
        verdict: "accepted" as const,
        notifyState: "sent" as const,
        notifiedAt: new Date(NOW.getTime() - (60 - i) * 60_000),
      })),
    );
    const held = await accepted();
    expect(await notifySiteMessage(t.db, held, deps())).toEqual({
      kind: "throttled",
    });
    // A day later the cap has room again; the held one is mentioned.
    const next = await accepted();
    const later = deps({ now: new Date(NOW.getTime() + 25 * 60 * 60_000) });
    const outcome = await notifySiteMessage(t.db, next, later);
    expect(outcome).toMatchObject({ kind: "sent", held: 1 });
    expect(later.sent[0]!.text).toContain(
      "1 more message was held by the daily email cap",
    );
  });
});

describe("confirm", () => {
  function deps(over: Partial<ConfirmDeps> = {}): ConfirmDeps & {
    sent: ResendEmail[];
  } {
    const sent: ResendEmail[] = [];
    return {
      apiKey: { kind: "set", value: "re_test" },
      contact: "hello@equin.ai",
      send: async (_key, email): Promise<ResendSendResult> => {
        sent.push(email);
        return { ok: true, id: `email-${sent.length}` };
      },
      attempt: 1,
      maxAttempts: 5,
      now: NOW,
      sent,
      ...over,
    };
  }

  async function accepted(
    over: Record<string, unknown> = {},
  ): Promise<SiteMessageId> {
    await send(over, { ip: `192.0.2.${enqueued.length + 100}` });
    return enqueued.at(-1)!;
  }

  async function row(id: SiteMessageId) {
    const [r] = await t.db
      .select()
      .from(siteMessages)
      .where(eq(siteMessages.id, id));
    return r!;
  }

  test("emails the visitor a copy, reply-to the site, independently of the notification", async () => {
    const id = await accepted({ message: "Line one\nLine two" });
    const d = deps();
    expect(await confirmSiteMessage(t.db, id, d)).toEqual({
      kind: "sent",
      providerId: "email-1",
    });
    expect(d.sent[0]).toMatchObject({
      from: "equin <noreply@equin.ai>",
      to: "visitor@example.com",
      replyTo: "hello@equin.ai",
      subject: "We received your message",
    });
    expect(d.sent[0]!.text).toContain("> Line one\n> Line two");
    expect(await row(id)).toMatchObject({
      confirmState: "sent",
      confirmError: null,
      // The notification is its own job: untouched.
      notifyState: "pending",
    });
    expect(await confirmSiteMessage(t.db, id, d)).toEqual({
      kind: "nothing-to-do",
    });
  });

  test("without a key, the confirmation is not-configured and nothing throws", async () => {
    const id = await accepted();
    const d = deps({ apiKey: { kind: "unset" } });
    expect(await confirmSiteMessage(t.db, id, d)).toEqual({
      kind: "not-configured",
    });
    expect(d.sent).toEqual([]);
    expect((await row(id)).confirmState).toBe("not-configured");
  });

  test("a refused send records the error and throws; the last attempt records failed", async () => {
    const id = await accepted();
    const refusing = deps({
      send: async () => ({ ok: false, status: 422, error: "bad address" }),
    });
    await expect(confirmSiteMessage(t.db, id, refusing)).rejects.toThrow(
      /bad address/,
    );
    expect(await row(id)).toMatchObject({
      confirmState: "pending",
      confirmError: "Resend answered 422: bad address",
    });
    await expect(
      confirmSiteMessage(t.db, id, { ...refusing, attempt: 5 }),
    ).rejects.toBeInstanceOf(Error);
    expect((await row(id)).confirmState).toBe("failed");
  });

  test("one address gets at most the per-address cap a day, whatever its case", async () => {
    const d = deps();
    for (let i = 0; i < CONFIRM_PER_ADDRESS_CAP; i++) {
      const id = await accepted();
      expect((await confirmSiteMessage(t.db, id, d)).kind).toBe("sent");
    }
    const over = await accepted({ replyTo: "Visitor@Example.com" });
    expect(await confirmSiteMessage(t.db, over, d)).toEqual({
      kind: "throttled",
    });
    expect((await row(over)).confirmState).toBe("throttled");
    // Another address is not affected.
    const other = await accepted({ replyTo: "someone@example.com" });
    expect((await confirmSiteMessage(t.db, other, d)).kind).toBe("sent");
  });
});

describe("mail check", () => {
  // Resend's ids are unique across every send (site_mail_sends.email_id is):
  // one counter for the whole block, never one per deps().
  let emails = 0;
  beforeEach(() => {
    emails = 0;
  });
  function deps(over: Partial<MailCheckDeps> = {}): MailCheckDeps & {
    sent: ResendEmail[];
  } {
    const sent: ResendEmail[] = [];
    return {
      apiKey: { kind: "set", value: "re_test" },
      to: "hello@equin.ai",
      send: async (_key, email): Promise<ResendSendResult> => {
        sent.push(email);
        return { ok: true, id: `check-${++emails}` };
      },
      attempt: 1,
      maxAttempts: 3,
      now: NOW,
      sent,
      ...over,
    };
  }

  test("sends a marked email to the site's own address, recorded as a canary", async () => {
    const d = deps();
    const outcome = await checkSiteMail(t.db, d);
    expect(outcome.kind).toBe("sent");
    const [send] = await t.db.select().from(siteMailSends);
    expect(send).toMatchObject({
      id: outcome.id,
      purpose: "canary",
      messageId: null,
      sendState: "sent",
      emailId: "check-1",
      sentAt: NOW,
    });
    expect(d.sent[0]).toMatchObject({
      from: "equin <noreply@equin.ai>",
      to: "hello@equin.ai",
      replyTo: "hello@equin.ai",
      tags: [{ name: "equin_send", value: outcome.id }],
    });
    expect(d.sent[0]!.subject.startsWith(CANARY_SUBJECT_PREFIX)).toBe(true);
    expect(canarySendIdOfSubject(d.sent[0]!.subject)).toBe(outcome.id);
  });

  test("without a key: a not-configured row, nothing sent or thrown", async () => {
    const d = deps({ apiKey: { kind: "unset" } });
    expect((await checkSiteMail(t.db, d)).kind).toBe("not-configured");
    expect(d.sent).toEqual([]);
    expect((await t.db.select().from(siteMailSends))[0]!.sendState).toBe(
      "not-configured",
    );
  });

  test("a retry reuses the pending check; the last attempt records failed", async () => {
    const refusing = deps({
      send: async () => ({ ok: false, status: 500, error: "down" }),
    });
    await expect(checkSiteMail(t.db, refusing)).rejects.toThrow(/down/);
    await expect(
      checkSiteMail(t.db, { ...refusing, attempt: 3 }),
    ).rejects.toBeInstanceOf(Error);
    const sends = await t.db.select().from(siteMailSends);
    expect(sends).toHaveLength(1);
    expect(sends[0]).toMatchObject({
      sendState: "failed",
      sendError: "Resend answered 500: down",
    });
  });

  test("is outside the notification's daily cap", async () => {
    for (let i = 0; i < DAILY_EMAIL_CAP + 1; i++) {
      await checkSiteMail(t.db, deps());
    }
    await send({}, { ip: "192.0.2.77" });
    const id = enqueued.at(-1)!;
    const outcome = await notifySiteMessage(t.db, id, {
      ...deps(),
      maxAttempts: 5,
    });
    expect(outcome.kind).toBe("sent");
  });
});

describe("resend webhook", () => {
  const SECRET = `whsec_${btoa("site webhook test key")}`;
  const NOW_MS = NOW.getTime();

  async function request(event: unknown, secret = SECRET): Promise<Request> {
    const body = JSON.stringify(event);
    const ts = String(Math.floor(NOW_MS / 1000));
    return new Request("http://box/api/site-messages/resend-events", {
      method: "POST",
      body,
      headers: {
        "content-type": "application/json",
        "svix-id": "msg_1",
        "svix-timestamp": ts,
        "svix-signature": await svixSignature(secret, "msg_1", ts, body),
      },
    });
  }

  const post = async (req: Promise<Request>, secret: string | null = SECRET) =>
    handleResendEvent(await req, {
      dbx: t.db,
      secret:
        secret === null ? { kind: "unset" } : { kind: "set", value: secret },
      nowMs: NOW_MS,
    });

  async function notified(): Promise<{
    messageId: SiteMessageId;
    sendId: string;
  }> {
    await send({}, { ip: "192.0.2.90" });
    const messageId = enqueued.at(-1)!;
    await notifySiteMessage(t.db, messageId, {
      apiKey: { kind: "set", value: "re_test" },
      to: "hello@equin.ai",
      send: async () => ({ ok: true, id: "email-x" }),
      attempt: 1,
      maxAttempts: 5,
      now: NOW,
    });
    const [s] = await t.db.select().from(siteMailSends);
    return { messageId, sendId: s!.id };
  }

  const bounced = (
    data: Record<string, unknown>,
    at = "2026-10-24T12:01:00.000Z",
  ) => ({
    type: "email.bounced",
    created_at: at,
    data: {
      email_id: "email-x",
      bounce: { type: "Permanent", message: "No such user." },
      ...data,
    },
  });

  test("a bounce stamps the send and the notified message", async () => {
    const { messageId, sendId } = await notified();
    const res = await post(request(bounced({ tags: { equin_send: sendId } })));
    expect(res.status).toBe(204);
    const [s] = await t.db.select().from(siteMailSends);
    expect(s).toMatchObject({
      delivery: "bounced",
      deliveryDetail: "Permanent: No such user.",
      deliveryAt: new Date("2026-10-24T12:01:00.000Z"),
    });
    const [m] = await t.db
      .select()
      .from(siteMessages)
      .where(eq(siteMessages.id, messageId));
    expect(m).toMatchObject({
      notifyState: "sent",
      notifyDelivery: "bounced",
      notifyDeliveryDetail: "Permanent: No such user.",
    });
  });

  test("without a tag the send is found by Resend's email id", async () => {
    await notified();
    expect((await post(request(bounced({})))).status).toBe(204);
    expect((await t.db.select().from(siteMailSends))[0]!.delivery).toBe(
      "bounced",
    );
  });

  test("a later delayed never overwrites the bounce; an older event is dropped", async () => {
    await notified();
    await post(request(bounced({})));
    await post(
      request({
        type: "email.delivery_delayed",
        created_at: "2026-10-24T12:05:00.000Z",
        data: { email_id: "email-x" },
      }),
    );
    await post(
      request({
        type: "email.delivered",
        created_at: "2026-10-24T12:00:30.000Z",
        data: { email_id: "email-x" },
      }),
    );
    expect((await t.db.select().from(siteMailSends))[0]!.delivery).toBe(
      "bounced",
    );
  });

  test("mail the site did not record, and other event types, are 204 and dropped", async () => {
    await notified();
    expect(
      (await post(request(bounced({ email_id: "someone-elses" })))).status,
    ).toBe(204);
    expect(
      (
        await post(
          request({
            type: "email.opened",
            created_at: "2026-10-24T12:01:00.000Z",
            data: { email_id: "email-x" },
          }),
        )
      ).status,
    ).toBe(204);
    expect((await t.db.select().from(siteMailSends))[0]!.delivery).toBeNull();
  });

  test("a wrong signature is 401, no secret 503, and nothing is recorded", async () => {
    await notified();
    const other = `whsec_${btoa("not the site's key")}`;
    expect((await post(request(bounced({}), other))).status).toBe(401);
    expect((await post(request(bounced({})), null)).status).toBe(503);
    expect((await t.db.select().from(siteMailSends))[0]!.delivery).toBeNull();
  });
});

describe("spam retention", () => {
  test("deletes spam older than the window, never an accepted message", async () => {
    const old = new Date(
      NOW.getTime() - (SPAM_RETENTION_DAYS + 1) * 86_400_000,
    );
    await send({ honeypot: "x" }, { now: old, ip: "192.0.2.50" });
    await send({}, { now: old, ip: "192.0.2.51" });
    await send({ honeypot: "x" }, { now: NOW, ip: "192.0.2.52" });
    await sweepExpired(t.db, {
      table: siteMessages,
      column: siteMessages.createdAt,
      cutoff: new Date(NOW.getTime() - SPAM_RETENTION_DAYS * 86_400_000),
      where: SPAM_ONLY,
    });
    expect(
      (await rows()).map((r) => [r.verdict, r.createdAt.toISOString()]),
    ).toEqual([
      ["accepted", old.toISOString()],
      ["spam", NOW.toISOString()],
    ]);
  });
});

describe("a mail check asked for now", () => {
  const MIN = 60 * 1000;
  async function canary(
    agoMs: number,
    sendState: "pending" | "sent" | "failed" = "sent",
  ) {
    await t.db.insert(siteMailSends).values({
      id: siteMailSendIdKind.mint(),
      purpose: "canary",
      createdAt: new Date(NOW.getTime() - agoMs),
      sendState,
    });
  }

  test("starts when no check was ever sent", async () => {
    expect(await mailCheckAskDecision(t.db, NOW)).toEqual({
      kind: "started",
      at: NOW.toISOString(),
    });
  });

  test("starts once the newest check is past the cooldown", async () => {
    await canary(3 * MIN);
    expect(await mailCheckAskDecision(t.db, NOW)).toEqual({
      kind: "started",
      at: NOW.toISOString(),
    });
  });

  test("refused while one is being sent", async () => {
    await canary(5 * MIN, "pending");
    expect(await mailCheckAskDecision(t.db, NOW)).toEqual({
      kind: "in-flight",
      since: new Date(NOW.getTime() - 5 * MIN).toISOString(),
    });
  });

  test("a pending check left by a dead run no longer counts as in flight", async () => {
    await canary(30 * MIN, "pending");
    expect((await mailCheckAskDecision(t.db, NOW)).kind).toBe("started");
  });

  test("refused within 2 min of the newest, a failed one included", async () => {
    await canary(30 * 1000, "failed");
    expect(await mailCheckAskDecision(t.db, NOW)).toEqual({
      kind: "cooldown",
      until: new Date(NOW.getTime() + 90 * 1000).toISOString(),
    });
  });

  test("refused past the daily cap, until the oldest leaves the window", async () => {
    for (let i = 0; i < MAIL_CHECKS_PER_DAY_MAX; i++)
      await canary((i + 3) * 10 * MIN);
    const oldest = (MAIL_CHECKS_PER_DAY_MAX + 2) * 10 * MIN;
    expect(await mailCheckAskDecision(t.db, NOW)).toEqual({
      kind: "daily-cap",
      until: new Date(NOW.getTime() - oldest + 24 * 60 * MIN).toISOString(),
    });
  });

  test("notifications are not counted", async () => {
    for (let i = 0; i < MAIL_CHECKS_PER_DAY_MAX; i++) {
      await t.db.insert(siteMailSends).values({
        id: siteMailSendIdKind.mint(),
        purpose: "notify",
        createdAt: new Date(NOW.getTime() - (i + 3) * MIN),
        sendState: "sent",
      });
    }
    expect(await mailCheckAskDecision(t.db, NOW)).toEqual({
      kind: "started",
      at: NOW.toISOString(),
    });
  });
});
