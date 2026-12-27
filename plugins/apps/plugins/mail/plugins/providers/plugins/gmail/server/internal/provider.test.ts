import { describe, expect, test } from "bun:test";
import { createQuotaPacer } from "@plugins/integrations/plugins/gmail/plugins/api/core";
import { createGmailClient } from "@plugins/integrations/plugins/gmail/plugins/api/server";
import {
  changeCursor,
  MailNotConnectedError,
  MailOutcomeUnknownError,
  MailRefusedError,
  MailUnreachableError,
  nativeMailboxId,
  providerQuery,
  roleMailboxId,
  messageId,
  threadVersion,
} from "@plugins/apps/plugins/mail/plugins/provider/core";
import { threadOfGmail } from "../../core";
import { HISTORY_PAGES_PER_CALL, createGmailMailProvider } from "./provider";

// Gmail answers in Google's wire shape (int64s as strings, batch multipart with
// CRLF and `response-` Content-IDs), made-up content, through the real client
// and pacer: only `fetch` is replaced.

type Req = {
  method: string;
  path: string;
  query: URLSearchParams;
  body: string;
};
/** Gmail's base64url body encoding. */
const encodeBase64Url = (b: Uint8Array) => Buffer.from(b).toString("base64url");

/** A JSON answer that keeps its text, so a batch can embed it as a part. */
type Canned = Response & { text_: string };
const json = (status: number, body: unknown): Canned => {
  const text = JSON.stringify(body);
  return Object.assign(
    new Response(text, {
      status,
      headers: { "Content-Type": "application/json; charset=UTF-8" },
    }),
    { text_: text },
  );
};
const err = (status: number, reason: string, message = reason) =>
  json(status, {
    error: {
      code: status,
      message,
      errors: [{ reason, message, domain: "global" }],
    },
  });

/** Answers a batch request part by part: each part's request line is routed like a plain call. */
function batch(req: Req, route: (r: Req) => Response): Response {
  const lines = [
    ...req.body.matchAll(/^(GET|POST|PUT|DELETE) (\S+) HTTP\/1\.1$/gm),
  ];
  const out = "batch_out";
  let body = "";
  lines.forEach((m, i) => {
    const url = new URL(`https://gmail.googleapis.com${m[2]!}`);
    const res = route({
      method: m[1]!,
      path: url.pathname,
      query: url.searchParams,
      body: "",
    });
    const text = (res as Canned).text_;
    body += `--${out}\r\nContent-Type: application/http\r\nContent-ID: <response-item-${i}>\r\n\r\n`;
    body += `HTTP/1.1 ${res.status} X\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${text}\r\n`;
  });
  return new Response(`${body}--${out}--\r\n`, {
    status: 200,
    headers: { "Content-Type": `multipart/mixed; boundary=${out}` },
  });
}

function gmail(
  route: (r: Req) => Response | undefined,
  o: { refusedToken?: boolean; accountName?: string } = {},
) {
  const sent: Req[] = [];
  const answer = (r: Req): Response => {
    const res = route(r);
    if (!res) throw new Error(`unexpected ${r.method} ${r.path}?${r.query}`);
    return res;
  };
  const fetch = async (url: string, init: RequestInit) => {
    const u = new URL(url);
    const body =
      typeof init.body === "string"
        ? init.body
        : init.body instanceof Uint8Array
          ? new TextDecoder().decode(init.body)
          : "";
    const req = {
      method: init.method ?? "GET",
      path: u.pathname,
      query: u.searchParams,
      body,
    };
    sent.push(req);
    return u.pathname === "/batch/gmail/v1" ? batch(req, answer) : answer(req);
  };
  const client = createGmailClient({
    accessToken: async () => {
      if (o.refusedToken) return "revoked";
      return "tok";
    },
    pacer: createQuotaPacer(),
    fetch,
    retry: { attempts: 1 },
  });
  return {
    provider: createGmailMailProvider(client, {
      name: async () => o.accountName ?? null,
    }),
    sent,
  };
}

const ME = "/gmail/v1/users/me";
const msg = (o: {
  id: string;
  thread: string;
  labels: string[];
  at: string;
  from: string;
  to?: string;
  subject?: string;
  mime?: string;
  headers?: { name: string; value: string }[];
  extra?: object;
}) => ({
  id: o.id,
  threadId: o.thread,
  labelIds: o.labels,
  // Gmail escapes its snippets as HTML; the summary carries plain text.
  snippet: `snippet ${o.id} d&#39;x`,
  historyId: "100",
  internalDate: o.at,
  payload: {
    partId: "",
    mimeType: o.mime ?? "multipart/alternative",
    filename: "",
    headers: [
      { name: "From", value: o.from },
      ...(o.to === undefined ? [] : [{ name: "To", value: o.to }]),
      ...(o.subject === undefined
        ? []
        : [{ name: "Subject", value: o.subject }]),
      ...(o.headers ?? []),
    ],
    body: { size: 0 },
    ...o.extra,
  },
});

const THREAD_A = {
  id: "00000000000000a1",
  historyId: "501",
  messages: [
    msg({
      id: "a1",
      thread: "00000000000000a1",
      labels: ["INBOX", "CATEGORY_PERSONAL"],
      at: "1767312000000",
      from: "=?UTF-8?B?w4lsaWU=?= <elie@x.test>",
      to: "Bo <bo@x.test>, cy@x.test",
      subject: "=?UTF-8?Q?Caf=C3=A9?=",
    }),
    msg({
      id: "a2",
      thread: "00000000000000a1",
      labels: ["INBOX", "UNREAD", "Label_7"],
      at: "1767315600000",
      from: "bo@x.test",
      to: "CY@x.test",
      mime: "multipart/mixed",
      headers: [
        { name: "List-Id", value: "Weekly news\r\n <weekly.x.test>" },
        { name: "List-Unsubscribe", value: "<https://x.test/u>" },
        { name: "List-Unsubscribe-Post", value: "List-Unsubscribe=One-Click" },
      ],
    }),
    msg({
      id: "a3",
      thread: "00000000000000a1",
      labels: ["DRAFT"],
      at: "1767399999000",
      from: "me@x.test",
    }),
  ],
};

describe("Gmail provider: reads", () => {
  test("getThreads: one metadata batch; labels become mailboxes and flags; a deleted thread is gone", async () => {
    const g = gmail((r) => {
      if (r.path === `${ME}/threads/00000000000000a1`) {
        expect(r.query.get("format")).toBe("metadata");
        expect(r.query.getAll("metadataHeaders")).toEqual([
          "From",
          "To",
          "Subject",
          "Content-Type",
          "List-Unsubscribe",
          "List-Unsubscribe-Post",
          "List-Id",
          "List-Post",
          "Auto-Submitted",
          "Precedence",
        ]);
        return json(200, THREAD_A);
      }
      if (r.path === `${ME}/threads/00000000000000f0`)
        return err(404, "notFound");
    });
    const [a, gone] = await g.provider.getThreads([
      threadOfGmail("00000000000000a1"),
      threadOfGmail("00000000000000f0"),
    ]);
    expect(gone).toEqual({
      id: threadOfGmail("00000000000000f0"),
      kind: "gone",
    });
    if (!a || a.kind !== "found") throw new Error("not found");
    expect(a.summary).toMatchObject({
      version: "501",
      subject: "Café",
      snippet: "snippet a3 d'x",
      messageCount: 3,
      unread: true,
      starred: false,
      hasDraft: true,
      hasAttachments: true,
      // The draft's later date is not the thread's.
      lastMessageAt: new Date(1767315600000),
      participants: [
        { name: "Élie", address: "elie@x.test" },
        { name: null, address: "bo@x.test" },
        { name: null, address: "me@x.test" },
      ],
      // To, deduped by address whatever its case.
      recipients: [
        { name: "Bo", address: "bo@x.test" },
        { name: null, address: "cy@x.test" },
      ],
    });
    expect(a.summary.mailboxes).toEqual(
      [
        nativeMailboxId("CATEGORY_PERSONAL"),
        nativeMailboxId("Label_7"),
        roleMailboxId("drafts"),
        roleMailboxId("inbox"),
      ].sort(),
    );
    // Per-message facts, for a per-message re-check over the cache.
    expect(
      a.summary.messages.map((m) => [
        m.id as string,
        m.unread,
        m.isDraft,
        m.mailboxes,
      ]),
    ).toEqual([
      [
        "a1",
        false,
        false,
        [nativeMailboxId("CATEGORY_PERSONAL"), roleMailboxId("inbox")],
      ],
      ["a2", true, false, [nativeMailboxId("Label_7"), roleMailboxId("inbox")]],
      ["a3", false, true, [roleMailboxId("drafts")]],
    ]);
    // Each message's sender and list headers (sorting's stage 0), folded
    // whitespace collapsed; a header the message lacks is null.
    const [a1, a2] = a.summary.messages;
    expect(a1!.from).toEqual({ name: "Élie", address: "elie@x.test" });
    expect(a1!.list.listId).toBeNull();
    expect(a2!.from).toEqual({ name: null, address: "bo@x.test" });
    expect(a2!.list).toEqual({
      unsubscribe: "<https://x.test/u>",
      unsubscribePost: "List-Unsubscribe=One-Click",
      listId: "Weekly news <weekly.x.test>",
      listPost: null,
      autoSubmitted: null,
      precedence: null,
    });
    expect(g.sent).toHaveLength(1);
  });

  test("listMessages: the compiled q with the cut, spam and trash included, the page token", async () => {
    const g = gmail((r) => {
      if (r.path === `${ME}/messages`) {
        return json(200, {
          messages: [{ id: "ma", threadId: "00000000000000a1" }],
          nextPageToken: "p2",
          resultSizeEstimate: 9,
        });
      }
    });
    const page = await g.provider.listMessages(
      providerQuery("in:inbox is:unread"),
      {
        olderThan: new Date("2026-01-02T00:00:00.400Z"),
        limit: 50,
        cursor: null,
      },
    );
    expect(page).toEqual({
      hits: [
        { thread: threadOfGmail("00000000000000a1"), message: "ma" as never },
      ],
      next: "p2" as never,
    });
    const q = g.sent[0]!.query;
    // The cut's second rounded up: a superset, never fewer.
    expect(q.get("q")).toBe("in:inbox is:unread before:1767312001");
    expect(q.get("includeSpamTrash")).toBe("true");
    expect(q.get("maxResults")).toBe("50");
  });

  test("getThreadContent: bodies as the UTF-8 Gmail transcodes them to, attachments by id or inline, a large body fetched", async () => {
    // Gmail's `full` format gives a text part's bytes transcoded to UTF-8,
    // its Content-Type still declaring the charset it was sent in.
    const cafe = new TextEncoder().encode("Café");
    const full = {
      id: "00000000000000c1",
      historyId: "77",
      messages: [
        msg({
          id: "c1",
          thread: "00000000000000c1",
          labels: ["INBOX", "STARRED"],
          at: "1767312000000",
          from: '"Doe, Ana" <ana@x.test>',
          subject: "Hi",
          mime: "multipart/mixed",
          extra: {
            headers: [
              { name: "From", value: '"Doe, Ana" <ana@x.test>' },
              { name: "To", value: "bo@x.test, Cy <cy@x.test>" },
              { name: "Subject", value: "Hi" },
              { name: "Message-ID", value: "<c1@x.test>" },
              { name: "References", value: "<r1@x> <r2@x>" },
            ],
            parts: [
              {
                partId: "0",
                mimeType: "multipart/alternative",
                filename: "",
                body: { size: 0 },
                parts: [
                  {
                    partId: "0.0",
                    mimeType: "text/plain",
                    filename: "",
                    headers: [
                      {
                        name: "Content-Type",
                        value: "text/plain; charset=ISO-8859-1",
                      },
                    ],
                    body: { size: 5, data: encodeBase64Url(cafe) },
                  },
                  {
                    partId: "0.1",
                    mimeType: "text/html",
                    filename: "",
                    headers: [
                      {
                        name: "Content-Type",
                        value: 'text/html; charset="x-unknown"',
                      },
                    ],
                    body: { size: 9, attachmentId: "BIGHTML" },
                  },
                ],
              },
              {
                partId: "1",
                mimeType: "application/pdf",
                filename: "q3.pdf",
                headers: [
                  {
                    name: "Content-Disposition",
                    value: 'attachment; filename="q3.pdf"',
                  },
                ],
                body: { size: 1000, attachmentId: "ATT1" },
              },
              {
                partId: "2",
                mimeType: "image/png",
                filename: "",
                headers: [
                  { name: "Content-ID", value: "<logo@x>" },
                  { name: "Content-Disposition", value: "inline" },
                ],
                body: {
                  size: 3,
                  data: encodeBase64Url(Uint8Array.from([1, 2, 3])),
                },
              },
            ],
          },
        }),
      ],
    };
    const g = gmail((r) => {
      if (r.path === `${ME}/threads/00000000000000c1`) return json(200, full);
      if (r.path === `${ME}/messages/c1/attachments/BIGHTML`)
        return json(200, {
          size: 9,
          // Not UTF-8 (Gmail did not transcode it), in a charset no decoder knows.
          data: encodeBase64Url(
            Uint8Array.from([...new TextEncoder().encode("<b>hi"), 0xe9]),
          ),
        });
      if (r.path === `${ME}/messages/c1`) return json(200, full.messages[0]);
    });
    const r = await g.provider.getThreadContent(
      threadOfGmail("00000000000000c1"),
    );
    if (r.kind !== "found") throw new Error("gone");
    const m = r.content.messages[0]!;
    expect(m.text).toEqual({ content: "Café", unknownCharset: null });
    expect(m.html).toEqual({
      content: "<b>hi\ufffd",
      unknownCharset: "x-unknown",
    });
    expect(m.to.map((p) => p.address)).toEqual(["bo@x.test", "cy@x.test"]);
    expect(m.from).toEqual({ name: "Doe, Ana", address: "ana@x.test" });
    expect(m.references).toEqual(["<r1@x>", "<r2@x>"]);
    expect(m.rfc822MessageId).toBe("<c1@x.test>");
    expect(m.starred).toBe(true);
    expect(
      m.attachments.map((a) => [
        a.filename,
        a.ref.partId,
        a.inline,
        a.contentId,
      ]),
    ).toEqual([
      ["q3.pdf", "1", false, null],
      ["", "2", true, "logo@x"],
    ]);
    // An inline attachment's bytes are re-read from the message.
    const logo = await g.provider.getAttachment(m.attachments[1]!.ref);
    expect([...logo]).toEqual([1, 2, 3]);
  });

  test("the MIME walk: a body split around an image is joined; a forwarded message and an invite are attachments", async () => {
    const enc = (t: string) => encodeBase64Url(new TextEncoder().encode(t));
    const part = (o: object) => ({ filename: "", body: { size: 0 }, ...o });
    const full = {
      id: "00000000000000e1",
      historyId: "9",
      messages: [
        msg({
          id: "m1",
          thread: "00000000000000e1",
          labels: ["INBOX"],
          at: "1767312000000",
          from: "a@x.test",
          mime: "multipart/mixed",
          extra: {
            parts: [
              part({
                partId: "0",
                mimeType: "text/html",
                body: { size: 5, data: enc("<p>a</p>") },
              }),
              part({
                partId: "1",
                mimeType: "image/png",
                headers: [{ name: "Content-ID", value: "<i1>" }],
                body: { size: 3, data: enc("png") },
              }),
              part({
                partId: "2",
                mimeType: "text/html",
                body: { size: 5, data: enc("<p>b</p>") },
              }),
              part({
                partId: "3",
                mimeType: "text/calendar",
                body: { size: 4, data: enc("VCAL") },
              }),
              part({
                partId: "4",
                mimeType: "message/rfc822",
                filename: "fwd.eml",
                body: { size: 50, attachmentId: "FWD" },
                parts: [
                  part({
                    partId: "4.0",
                    mimeType: "text/plain",
                    body: { size: 5, data: enc("inner") },
                  }),
                ],
              }),
            ],
          },
        }),
      ],
    };
    const g = gmail((r) =>
      r.path === `${ME}/threads/00000000000000e1` ? json(200, full) : undefined,
    );
    const r = await g.provider.getThreadContent(
      threadOfGmail("00000000000000e1"),
    );
    if (r.kind !== "found") throw new Error("gone");
    const m = r.content.messages[0]!;
    expect(m.html?.content).toBe("<p>a</p>\n<p>b</p>");
    // The forwarded message's own body is not this message's.
    expect(m.text).toBeNull();
    expect(m.attachments.map((a) => [a.mimeType, a.ref.handle])).toEqual([
      ["image/png", "inline-part:1"],
      ["text/calendar", "inline-part:3"],
      ["message/rfc822", "FWD"],
    ]);
  });

  test("an emoji reaction's part is read as the message's reaction, not a file", async () => {
    const enc = (t: string) => encodeBase64Url(new TextEncoder().encode(t));
    const part = (o: object) => ({ filename: "", body: { size: 0 }, ...o });
    const reactionMessage = (id: string, json: string) =>
      msg({
        id,
        thread: "00000000000000e2",
        labels: ["INBOX"],
        at: "1767312000000",
        from: "a@x.test",
        mime: "multipart/alternative",
        extra: {
          parts: [
            part({
              partId: "0",
              mimeType: "text/plain",
              body: { size: 5, data: enc("A reacted via Gmail") },
            }),
            part({
              partId: "1",
              mimeType: "text/vnd.google.email-reaction+json",
              headers: [
                {
                  name: "Content-Type",
                  value: 'text/vnd.google.email-reaction+json; charset="UTF-8"',
                },
              ],
              body: { size: 30, data: enc(json) },
            }),
          ],
        },
      });
    const full = {
      id: "00000000000000e2",
      historyId: "9",
      messages: [
        reactionMessage("m1", '{"version":1,"emoji":"❤️"}'),
        // One we cannot read: a plain message, its part a file.
        reactionMessage("m2", '{"version":2,"emoji":"❤️"}'),
      ],
    };
    const g = gmail((r) =>
      r.path === `${ME}/threads/00000000000000e2` ? json(200, full) : undefined,
    );
    const r = await g.provider.getThreadContent(
      threadOfGmail("00000000000000e2"),
    );
    if (r.kind !== "found") throw new Error("gone");
    const [read, unread] = r.content.messages;
    expect(read!.reaction).toEqual({ emoji: "❤️" });
    expect(read!.attachments).toEqual([]);
    expect(read!.text?.content).toBe("A reacted via Gmail");
    expect(unread!.reaction).toBeNull();
    expect(unread!.attachments.map((a) => a.mimeType)).toEqual([
      "text/vnd.google.email-reaction+json",
    ]);
  });

  test("a forwarded message Gmail gave only as its parts is read from the message's raw bytes", async () => {
    const enc = (t: string) => encodeBase64Url(new TextEncoder().encode(t));
    const inner = "From: b@x.test\r\nSubject: Inner\r\n\r\ninner body";
    const raw = [
      "From: a@x.test",
      'Content-Type: multipart/mixed; boundary="o"',
      "",
      "--o",
      "Content-Type: text/plain",
      "",
      "outer",
      "--o",
      "Content-Type: message/rfc822",
      "",
      inner,
      "--o--",
      "",
    ].join("\r\n");
    const m1 = msg({
      id: "f1",
      thread: "00000000000000f1",
      labels: ["INBOX"],
      at: "1767312000000",
      from: "a@x.test",
      mime: "multipart/mixed",
      extra: {
        parts: [
          {
            partId: "0",
            mimeType: "text/plain",
            filename: "",
            body: { size: 5, data: enc("outer") },
          },
          {
            partId: "1",
            mimeType: "message/rfc822",
            filename: "",
            body: { size: 0 },
            parts: [
              {
                partId: "1.0",
                mimeType: "text/plain",
                filename: "",
                body: { size: 10, data: enc("inner body") },
              },
            ],
          },
        ],
      },
    });
    const g = gmail((r) => {
      if (r.path === `${ME}/threads/00000000000000f1`)
        return json(200, {
          id: "00000000000000f1",
          historyId: "9",
          messages: [m1],
        });
      if (r.path === `${ME}/messages/f1` && r.query.get("format") === "raw")
        return json(200, {
          id: "f1",
          threadId: "00000000000000f1",
          raw: enc(raw),
        });
    });
    const r = await g.provider.getThreadContent(
      threadOfGmail("00000000000000f1"),
    );
    if (r.kind !== "found") throw new Error("gone");
    const fwd = r.content.messages[0]!.attachments;
    expect(fwd.map((a) => [a.mimeType, a.ref.handle])).toEqual([
      ["message/rfc822", "raw-part:1"],
    ]);
    const bytes = await g.provider.getAttachment(fwd[0]!.ref);
    expect(new TextDecoder().decode(bytes)).toBe(inner);
  });

  test("getMessageContent: one message read with messages.get, versioned by its historyId; gone when missing or moved", async () => {
    const enc = (t: string) => encodeBase64Url(new TextEncoder().encode(t));
    const one = {
      ...msg({
        id: "d1",
        thread: "00000000000000d1",
        labels: ["INBOX", "UNREAD"],
        at: "1767312000000",
        from: "Ana <ana@x.test>",
        subject: "Hi",
        mime: "text/plain",
        extra: { body: { size: 2, data: enc("hi") } },
      }),
      historyId: "321",
    };
    const g = gmail((r) => {
      if (r.path === `${ME}/messages/d1`) return json(200, one);
      if (r.path === `${ME}/messages/d2`)
        return json(200, { ...one, id: "d2", threadId: "00000000000000d9" });
      if (r.path === `${ME}/messages/d3`) return err(404, "notFound");
    });
    const thread = threadOfGmail("00000000000000d1");
    const r = await g.provider.getMessageContent(thread, messageId("d1"));
    if (r.kind !== "found") throw new Error("gone");
    expect(r.content.id).toBe(thread);
    expect(String(r.content.version)).toBe("321");
    expect(
      r.content.messages.map((m) => [String(m.id), m.text?.content]),
    ).toEqual([["d1", "hi"]]);
    expect(r.content.messages[0]!.unread).toBe(true);
    expect(g.sent.map((q) => [q.path, q.query.get("format")])).toEqual([
      [`${ME}/messages/d1`, "full"],
    ]);
    expect(
      (await g.provider.getMessageContent(thread, messageId("d2"))).kind,
    ).toBe("gone");
    expect(
      (await g.provider.getMessageContent(thread, messageId("d3"))).kind,
    ).toBe("gone");
  });

  test("listMailboxes: counts in one batch, flags left out, nested labels parented", async () => {
    const labels = [
      { id: "INBOX", name: "INBOX", type: "system" },
      { id: "UNREAD", name: "UNREAD", type: "system" },
      { id: "STARRED", name: "STARRED", type: "system" },
      { id: "Label_1", name: "Work", type: "user" },
      {
        id: "Label_2",
        name: "Work/Clients",
        type: "user",
        color: { textColor: "#fff", backgroundColor: "#000" },
      },
    ];
    const g = gmail((r) => {
      if (r.path === `${ME}/labels`) return json(200, { labels });
      const id = /labels\/(.+)$/.exec(r.path)?.[1];
      const l = labels.find((x) => x.id === id);
      if (l) return json(200, { ...l, threadsTotal: 4, threadsUnread: 1 });
    });
    const boxes = await g.provider.listMailboxes();
    expect(boxes.map((b) => [b.id, b.name, b.role, b.parentId])).toEqual([
      ["role:inbox", "Inbox", "inbox", null],
      ["Label_1", "Work", null, null],
      ["Label_2", "Clients", null, "Label_1"],
    ]);
    expect(boxes[2]!.counts).toEqual({ threads: 4, unread: 1 });
    expect(boxes[2]!.color).toEqual({ text: "#fff", background: "#000" });
    // labels.list, then one batch for the three mailboxes' counts.
    expect(g.sent).toHaveLength(2);
  });
});

describe("Gmail provider: changes", () => {
  const rec = (id: string, thread: string) => ({
    id,
    messages: [{ id: `m${id}`, threadId: thread }],
    labelsAdded: [
      {
        message: { id: `m${id}`, threadId: thread, labelIds: ["STARRED"] },
        labelIds: ["STARRED"],
      },
    ],
  });
  const added = (id: string, thread: string) => ({
    id,
    messages: [{ id: `m${id}`, threadId: thread }],
    messagesAdded: [{ message: { id: `m${id}`, threadId: thread } }],
  });

  test("pages until done; the next cursor is the mailbox's", async () => {
    const g = gmail((r) => {
      if (r.path !== `${ME}/history`) return undefined;
      return r.query.get("pageToken") === null
        ? json(200, {
            history: [
              added("11", "0000000000000001"),
              rec("12", "0000000000000002"),
            ],
            nextPageToken: "n",
            historyId: "20",
          })
        : json(200, {
            history: [rec("13", "0000000000000001")],
            historyId: "20",
          });
    });
    expect(await g.provider.changesSince(changeCursor("10"))).toEqual({
      kind: "changes",
      // A message added: re-read, whatever else moved on the thread.
      threads: [threadOfGmail("0000000000000001")],
      relabeled: [
        {
          thread: threadOfGmail("0000000000000002"),
          version: threadVersion("12"),
          messages: [
            {
              id: messageId("m12"),
              mailboxes: [],
              unread: false,
              starred: true,
            },
          ],
        },
      ],
      deletions: [],
      mailboxes: "changed",
      next: changeCursor("20"),
      more: false,
    });
  });

  test("a label-only change is a relabel: each message's labels as its last record gives them", async () => {
    const t = "00000000000000aa";
    const g = gmail((r) =>
      r.path === `${ME}/history`
        ? json(200, {
            history: [
              {
                id: "31",
                messages: [{ id: "ma", threadId: t }],
                labelsRemoved: [
                  {
                    message: { id: "ma", threadId: t, labelIds: ["UNREAD"] },
                    labelIds: ["INBOX"],
                  },
                ],
              },
              {
                id: "32",
                messages: [{ id: "ma", threadId: t }],
                labelsRemoved: [
                  // Google omits an empty list: no label left.
                  { message: { id: "ma", threadId: t }, labelIds: ["UNREAD"] },
                ],
              },
              {
                id: "33",
                messages: [{ id: "mb", threadId: t }],
                labelsAdded: [
                  {
                    message: {
                      id: "mb",
                      threadId: t,
                      labelIds: ["INBOX", "Label_7", "UNREAD"],
                    },
                    labelIds: ["Label_7"],
                  },
                ],
              },
            ],
            historyId: "40",
          })
        : undefined,
    );
    expect(await g.provider.changesSince(changeCursor("30"))).toEqual({
      kind: "changes",
      threads: [],
      relabeled: [
        {
          thread: threadOfGmail(t),
          version: threadVersion("33"),
          messages: [
            {
              id: messageId("ma"),
              mailboxes: [],
              unread: false,
              starred: false,
            },
            {
              id: messageId("mb"),
              mailboxes: [nativeMailboxId("Label_7"), roleMailboxId("inbox")],
              unread: true,
              starred: false,
            },
          ],
        },
      ],
      deletions: [],
      mailboxes: "changed",
      next: changeCursor("40"),
      more: false,
    });
  });

  test("messages deleted for good are deletions, never a re-read — unless the thread also gained one or a surviving one moved", async () => {
    const [purged, trashed, replied, moved] = ["a1", "a2", "a3", "a4"].map(
      (x) => `00000000000000${x}`,
    ) as [string, string, string, string];
    const del = (id: string, message: string, threadId: string) => ({
      id,
      messages: [{ id: message, threadId }],
      messagesDeleted: [{ message: { id: message, threadId } }],
    });
    const trash = (id: string, message: string, threadId: string) => ({
      id,
      messages: [{ id: message, threadId }],
      labelsAdded: [
        {
          message: { id: message, threadId, labelIds: ["TRASH"] },
          labelIds: ["TRASH"],
        },
      ],
    });
    const g = gmail((r) =>
      r.path === `${ME}/history`
        ? json(200, {
            history: [
              del("41", "p1", purged),
              del("42", "p2", purged),
              trash("43", "q1", trashed),
              del("44", "q1", trashed),
              added("45", replied),
              del("46", "r0", replied),
              trash("47", "s1", moved),
              del("48", "s2", moved),
            ],
            historyId: "50",
          })
        : undefined,
    );
    expect(await g.provider.changesSince(changeCursor("40"))).toEqual({
      kind: "changes",
      threads: [threadOfGmail(replied), threadOfGmail(moved)],
      relabeled: [],
      deletions: [
        {
          thread: threadOfGmail(purged),
          messages: [messageId("p1"), messageId("p2")],
        },
        { thread: threadOfGmail(trashed), messages: [messageId("q1")] },
      ],
      mailboxes: "changed",
      next: changeCursor("50"),
      more: false,
    });
  });

  test("a draft label moving is a re-read; a record naming messages with no typed change is nothing", async () => {
    const g = gmail((r) =>
      r.path === `${ME}/history`
        ? json(200, {
            history: [
              {
                id: "51",
                messages: [{ id: "md", threadId: "00000000000000d1" }],
                labelsRemoved: [
                  {
                    message: {
                      id: "md",
                      threadId: "00000000000000d1",
                      labelIds: ["SENT"],
                    },
                    labelIds: ["DRAFT"],
                  },
                ],
              },
              // 333 of 500 records on the real account (2026-12-02): no
              // typed change, nothing a summary holds moved.
              {
                id: "52",
                messages: [{ id: "mu", threadId: "00000000000000e1" }],
              },
            ],
            historyId: "60",
          })
        : undefined,
    );
    expect(await g.provider.changesSince(changeCursor("50"))).toEqual({
      kind: "changes",
      threads: [threadOfGmail("00000000000000d1")],
      relabeled: [],
      deletions: [],
      mailboxes: "changed",
      next: changeCursor("60"),
      more: false,
    });
    const quiet = gmail((r) =>
      r.path === `${ME}/history`
        ? json(200, {
            history: [
              {
                id: "52",
                messages: [{ id: "mu", threadId: "00000000000000e1" }],
              },
            ],
            historyId: "60",
          })
        : undefined,
    );
    expect(await quiet.provider.changesSince(changeCursor("50"))).toEqual({
      kind: "changes",
      threads: [],
      relabeled: [],
      deletions: [],
      mailboxes: "unchanged",
      next: changeCursor("60"),
      more: false,
    });
  });

  test("a cursor Gmail no longer has is a reset", async () => {
    const g = gmail((r) =>
      r.path === `${ME}/history` ? err(404, "notFound") : undefined,
    );
    expect(await g.provider.changesSince(changeCursor("1"))).toEqual({
      kind: "reset",
    });
  });

  test("past the page budget, more: true and the cursor resumes after the last record read", async () => {
    let n = 0;
    const g = gmail((r) => {
      if (r.path !== `${ME}/history`) return undefined;
      n++;
      return json(200, {
        history: [rec(String(100 + n), n.toString(16).padStart(16, "0"))],
        nextPageToken: `p${n}`,
        historyId: "999",
      });
    });
    const c = await g.provider.changesSince(changeCursor("100"));
    expect(c).toMatchObject({
      kind: "changes",
      more: true,
      next: String(100 + HISTORY_PAGES_PER_CALL),
    });
    expect(n).toBe(HISTORY_PAGES_PER_CALL);
  });
});

describe("Gmail provider: writes", () => {
  const mime = (id: string) =>
    new TextEncoder().encode(`Message-ID: ${id}\r\nSubject: Hi\r\n\r\nbody`);

  test("archive removes INBOX from every target message in one batchModify", async () => {
    const g = gmail((r) =>
      r.path.endsWith("/messages/batchModify") ? json(200, {}) : undefined,
    );
    await g.provider.archive([
      {
        thread: threadOfGmail("0000000000000001"),
        messages: [messageId("m1"), messageId("m2")],
      },
      {
        thread: threadOfGmail("0000000000000002"),
        messages: [messageId("m3")],
      },
    ]);
    expect(g.sent.map((s) => [s.path, JSON.parse(s.body)])).toEqual([
      [
        `${ME}/messages/batchModify`,
        { ids: ["m1", "m2", "m3"], removeLabelIds: ["INBOX"] },
      ],
    ]);
  });

  test("trash and move to inbox are label changes on the messages", async () => {
    const g = gmail((r) =>
      r.path.endsWith("/messages/batchModify") ? json(200, {}) : undefined,
    );
    const t = [
      {
        thread: threadOfGmail("0000000000000001"),
        messages: [messageId("m1")],
      },
    ];
    await g.provider.trash(t);
    await g.provider.moveToInbox(t);
    expect(g.sent.map((s) => JSON.parse(s.body))).toEqual([
      { ids: ["m1"], addLabelIds: ["TRASH"], removeLabelIds: ["INBOX"] },
      {
        ids: ["m1"],
        addLabelIds: ["INBOX"],
        removeLabelIds: ["TRASH", "SPAM"],
      },
    ]);
  });

  test("a send whose answer was lost is resolved by its Message-ID, never resent", async () => {
    const found = gmail((r) => {
      if (r.path.endsWith("/messages/send")) return err(503, "backendError");
      if (r.path === `${ME}/messages`) {
        expect(r.query.get("q")).toBe("rfc822msgid:s1@x.test");
        return json(200, {
          messages: [{ id: "m9", threadId: "0000000000000009" }],
          resultSizeEstimate: 1,
        });
      }
    });
    expect(
      await found.provider.send({
        mime: mime("<s1@x.test>"),
        threadId: null,
        rfc822MessageId: "<s1@x.test>",
      }),
    ).toEqual({
      messageId: "m9" as never,
      threadId: threadOfGmail("0000000000000009"),
    });
    expect(found.sent.filter((s) => s.path.endsWith("/send"))).toHaveLength(1);

    const lost = gmail((r) => {
      if (r.path.endsWith("/messages/send")) return err(503, "backendError");
      if (r.path === `${ME}/messages`)
        return json(200, { resultSizeEstimate: 0 });
    });
    const e = await lost.provider
      .send({
        mime: mime("<s2@x.test>"),
        threadId: null,
        rfc822MessageId: "<s2@x.test>",
      })
      .catch((x: unknown) => x);
    expect(e).toBeInstanceOf(MailOutcomeUnknownError);
    expect(lost.sent.filter((s) => s.path.endsWith("/send"))).toHaveLength(1);
  });

  test("a sent message Gmail renamed is found by the sent-id header the send added", async () => {
    let uploaded = "";
    const g = gmail((r) => {
      if (r.path.endsWith("/messages/send")) {
        uploaded = r.body;
        return err(503, "backendError");
      }
      if (
        r.path === `${ME}/messages` &&
        r.query.get("q")?.startsWith("rfc822msgid:")
      )
        return json(200, { resultSizeEstimate: 0 });
      if (r.path === `${ME}/messages`) {
        expect(r.query.get("q")).toBe("(in:sent OR in:drafts) newer_than:2d");
        return json(200, {
          messages: [
            { id: "m7", threadId: "0000000000000007" },
            { id: "m8", threadId: "0000000000000008" },
          ],
          resultSizeEstimate: 2,
        });
      }
      const id = r.path.split("/").at(-1)!;
      expect(r.query.getAll("metadataHeaders")).toEqual(["X-Equin-Message-Id"]);
      return json(200, {
        id,
        threadId: id.replace("m", "t"),
        payload: {
          partId: "",
          mimeType: "text/plain",
          filename: "",
          headers:
            id === "m8"
              ? [{ name: "X-Equin-Message-Id", value: "<s4@x.test>" }]
              : [],
          body: { size: 0 },
        },
      });
    });
    expect(
      await g.provider.send({
        mime: mime("<s4@x.test>"),
        threadId: null,
        rfc822MessageId: "<s4@x.test>",
      }),
    ).toEqual({
      messageId: "m8" as never,
      threadId: threadOfGmail("0000000000000008"),
    });
    expect(uploaded).toContain(
      "X-Equin-Message-Id: <s4@x.test>\r\nMessage-ID: <s4@x.test>",
    );
  });

  test("a send Gmail refuses as asked (a 400) is MailRefusedError, nothing to reconcile", async () => {
    const g = gmail((r) =>
      r.path.endsWith("/messages/send")
        ? err(400, "invalidArgument", "Invalid To header")
        : undefined,
    );
    const e = await g.provider
      .send({
        mime: mime("<s5@x.test>"),
        threadId: null,
        rfc822MessageId: "<s5@x.test>",
      })
      .catch((x: unknown) => x);
    expect(e).toBeInstanceOf(MailRefusedError);
    expect(g.sent).toHaveLength(1);
  });

  test("a draft deleted in Gmail is made again on the next save", async () => {
    const g = gmail((r) => {
      if (r.method === "PUT" && r.path.includes("/drafts/r-old"))
        return err(404, "notFound");
      if (r.method === "POST" && r.path.endsWith("/drafts"))
        return json(200, {
          id: "r-new",
          message: { id: "m-new", threadId: "00000000000000b1" },
        });
    });
    expect(
      await g.provider.saveDraft(
        {
          mime: mime("<d1@x.test>"),
          threadId: null,
          rfc822MessageId: "<d1@x.test>",
        },
        "r-old" as never,
      ),
    ).toEqual({
      draftId: "r-new" as never,
      messageId: "m-new" as never,
      threadId: threadOfGmail("00000000000000b1"),
    });
  });

  test("a send whose lookup fails too stays outcome-unknown, never unreachable", async () => {
    let sends = 0;
    const client = createGmailClient({
      accessToken: async () => "tok",
      pacer: createQuotaPacer(),
      // The connection drops on the send, and stays down for the lookup.
      fetch: (url) => {
        if (url.includes("/messages/send")) sends++;
        return Promise.reject(new TypeError("connection reset"));
      },
      retry: { attempts: 1 },
    });
    const e = await createGmailMailProvider(client, { name: async () => null })
      .send({
        mime: mime("<s3@x.test>"),
        threadId: null,
        rfc822MessageId: "<s3@x.test>",
      })
      .catch((x: unknown) => x);
    expect(e).toBeInstanceOf(MailOutcomeUnknownError);
    expect(sends).toBe(1);
  });

  test("an outgoing message must carry the Message-ID it is reconciled by", async () => {
    const g = gmail(() => undefined);
    await expect(
      g.provider.send({
        mime: mime("<a@x>"),
        threadId: null,
        rfc822MessageId: "<b@x>",
      }),
    ).rejects.toThrow("Message-ID");
  });

  test("creating a label that exists (409) answers the existing one", async () => {
    const g = gmail((r) => {
      if (r.path === `${ME}/labels` && r.method === "GET")
        return json(200, {
          labels: [
            { id: "Label_1", name: "Work", type: "user" },
            { id: "Label_5", name: "Work/New", type: "user" },
          ],
        });
      if (r.path === `${ME}/labels` && r.method === "POST")
        return err(409, "duplicate", "Label name exists or conflicts");
    });
    const m = await g.provider.createMailbox({
      name: "New",
      parentId: nativeMailboxId("Label_1"),
    });
    expect(m).toMatchObject({
      id: "Label_5",
      name: "New",
      parentId: "Label_1",
    });
  });
});

describe("Gmail provider: label tree writes", () => {
  const LABELS = [
    { id: "Label_1", name: "Work", type: "user" },
    { id: "Label_2", name: "Work/Clients", type: "user" },
    { id: "Label_3", name: "Work/Clients/EU", type: "user" },
    { id: "Label_4", name: "Home", type: "user" },
  ];
  /** Answers the listing, and every patch / delete with an empty label; records the patches' bodies. */
  function tree() {
    const patches: { id: string; body: unknown }[] = [];
    const deleted: string[] = [];
    const g = gmail((r) => {
      if (r.path === `${ME}/labels` && r.method === "GET")
        return json(200, { labels: LABELS });
      const m = /\/labels\/(Label_\d+)$/.exec(r.path);
      if (m && r.method === "PATCH") {
        patches.push({ id: m[1]!, body: JSON.parse(r.body) });
        // labels.patch answers without `type` (measured).
        return json(200, { id: m[1], name: "x" });
      }
      if (m && r.method === "DELETE") {
        deleted.push(m[1]!);
        return new Response(null, { status: 204 });
      }
    });
    return { g, patches, deleted };
  }

  test("moving a label renames it and every label under it", async () => {
    const { g, patches } = tree();
    await g.provider.moveMailbox(
      nativeMailboxId("Label_2"),
      nativeMailboxId("Label_4"),
    );
    expect(patches).toEqual([
      { id: "Label_2", body: { name: "Home/Clients" } },
      { id: "Label_3", body: { name: "Home/Clients/EU" } },
    ]);
  });

  test("a label cannot move under itself", async () => {
    const { g } = tree();
    await expect(
      g.provider.moveMailbox(
        nativeMailboxId("Label_1"),
        nativeMailboxId("Label_3"),
      ),
    ).rejects.toBeInstanceOf(MailRefusedError);
  });

  test("deleting a label lifts its sub-labels to its parent first", async () => {
    const { g, patches, deleted } = tree();
    await g.provider.deleteMailbox(nativeMailboxId("Label_1"));
    expect(patches).toEqual([
      { id: "Label_2", body: { name: "Clients" } },
      { id: "Label_3", body: { name: "Clients/EU" } },
    ]);
    expect(deleted).toEqual(["Label_1"]);
  });

  test("a root named with a slash keeps its own name: rename, delete lift and nesting it", async () => {
    const patches: { id: string; body: unknown }[] = [];
    const g = gmail((r) => {
      if (r.path === `${ME}/labels` && r.method === "GET")
        return json(200, {
          labels: [
            // No label "a": Gmail lists "a/b" as a root named "a/b".
            { id: "Label_7", name: "a/b", type: "user" },
            { id: "Label_8", name: "a/b/x", type: "user" },
            { id: "Label_4", name: "Home", type: "user" },
          ],
        });
      const m = /\/labels\/(Label_\d+)$/.exec(r.path);
      if (m && r.method === "PATCH") {
        patches.push({ id: m[1]!, body: JSON.parse(r.body) });
        return json(200, { id: m[1], name: "x" });
      }
      if (m && r.method === "DELETE")
        return new Response(null, { status: 204 });
    });
    await g.provider.renameMailbox(nativeMailboxId("Label_7"), "c");
    expect(patches).toEqual([
      { id: "Label_7", body: { name: "c" } },
      { id: "Label_8", body: { name: "c/x" } },
    ]);
    patches.length = 0;
    await g.provider.deleteMailbox(nativeMailboxId("Label_7"));
    expect(patches).toEqual([{ id: "Label_8", body: { name: "x" } }]);
    await expect(
      g.provider.moveMailbox(
        nativeMailboxId("Label_7"),
        nativeMailboxId("Label_4"),
      ),
    ).rejects.toBeInstanceOf(MailRefusedError);
  });

  test("a name clash anywhere in the subtree refuses before any write", async () => {
    const patches: string[] = [];
    const g = gmail((r) => {
      if (r.path === `${ME}/labels` && r.method === "GET")
        return json(200, {
          labels: [
            ...LABELS,
            // "Home/clients/EU" would be taken by the move's second rename.
            { id: "Label_9", name: "Home/clients/eu", type: "user" },
          ],
        });
      if (r.method === "PATCH" || r.method === "DELETE") {
        patches.push(r.path);
        return json(200, {});
      }
    });
    const moved = await g.provider
      .moveMailbox(nativeMailboxId("Label_2"), nativeMailboxId("Label_4"))
      .catch((e: unknown) => e);
    expect(moved).toBeInstanceOf(MailRefusedError);
    expect(patches).toEqual([]);
  });

  test("a colour is a palette pair, or null to clear; any other is refused", async () => {
    const { g, patches } = tree();
    await g.provider.setMailboxColor(nativeMailboxId("Label_4"), {
      background: "#fb4c2f",
      text: "#ffffff",
    });
    await g.provider.setMailboxColor(nativeMailboxId("Label_4"), null);
    expect(patches).toEqual([
      {
        id: "Label_4",
        body: { color: { backgroundColor: "#fb4c2f", textColor: "#ffffff" } },
      },
      { id: "Label_4", body: { color: null } },
    ]);
    await expect(
      g.provider.setMailboxColor(nativeMailboxId("Label_4"), {
        background: "#123456",
        text: "#ffffff",
      }),
    ).rejects.toBeInstanceOf(MailRefusedError);
  });
});

describe("Gmail provider: failures in the contract's words", () => {
  test("unreachable Gmail is MailUnreachableError", async () => {
    const client = createGmailClient({
      accessToken: async () => "tok",
      pacer: createQuotaPacer(),
      fetch: () => Promise.reject(new TypeError("fetch failed")),
      retry: { attempts: 1 },
    });
    const e = await createGmailMailProvider(client, { name: async () => null })
      .currentCursor()
      .catch((x: unknown) => x);
    expect(e).toBeInstanceOf(MailUnreachableError);
  });

  test("a token Gmail keeps refusing is MailNotConnectedError", async () => {
    const g = gmail(
      (r) => (r.path === `${ME}/profile` ? err(401, "authError") : undefined),
      { refusedToken: true },
    );
    const e = await g.provider.currentCursor().catch((x: unknown) => x);
    expect(e).toBeInstanceOf(MailNotConnectedError);
    expect((e as MailNotConnectedError).needsConsent).toBe(true);
  });
});

describe("Gmail provider: the send-as identity", () => {
  const sendAs = (list: unknown[]) => (r: Req) =>
    r.method === "GET" && r.path === "/gmail/v1/users/me/settings/sendAs"
      ? json(200, { sendAs: list })
      : undefined;

  test("the address's own identity (not the default alias): its own name, its HTML signature; an unknown address is loud", async () => {
    const { provider } = gmail(
      sendAs([
        { sendAsEmail: "me@x.test", isPrimary: true, displayName: "" },
        {
          sendAsEmail: "alias@x.test",
          isDefault: true,
          displayName: " Mia M. ",
          signature: "<b>Mia</b>",
        },
      ]),
      { accountName: "Mia Moreau" },
    );
    expect(await provider.sendIdentity("Alias@x.test")).toEqual({
      address: "alias@x.test",
      displayName: "Mia M.",
      signature: { html: "<b>Mia</b>" },
    });
    // The primary, its name left empty: the Google account's.
    expect(await provider.sendIdentity("me@x.test")).toEqual({
      address: "me@x.test",
      displayName: "Mia Moreau",
      signature: null,
    });
    await expect(provider.sendIdentity("other@x.test")).rejects.toThrow(
      /no send-as identity for other@x\.test/,
    );
  });

  test("a primary address with no name of its own goes out under the Google account's name; nothing set: none", async () => {
    const named = gmail(
      sendAs([{ sendAsEmail: "me@x.test", isPrimary: true, isDefault: true }]),
      { accountName: "Mia Moreau" },
    );
    expect(await named.provider.sendIdentity("me@x.test")).toEqual({
      address: "me@x.test",
      displayName: "Mia Moreau",
      signature: null,
    });
    const bare = gmail(
      sendAs([
        {
          sendAsEmail: "me@x.test",
          isPrimary: true,
          isDefault: true,
          signature: " ",
        },
      ]),
    );
    expect(await bare.provider.sendIdentity("me@x.test")).toEqual({
      address: "me@x.test",
      displayName: null,
      signature: null,
    });
  });
});
