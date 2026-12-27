import { matchesFilter } from "@plugins/network/plugins/live/plugins/filter/core";
import {
  assertOutgoingMessageId,
  changeCursor,
  compileCanonicalMailQuery,
  decodeCanonicalMailQuery,
  deriveThreadSummary,
  draftId as toDraftId,
  listCursor,
  MAIL_QUERY_COLUMNS,
  MailOutcomeUnknownError,
  MailRefusedError,
  messageId as toMessageId,
  nativeMailboxId,
  roleMailboxId,
  threadIdKind,
  threadVersion,
  type CompiledMailQuery,
  type Mailbox,
  type MailboxColor,
  type MailboxId,
  type MailCallOptions,
  type MailChanges,
  type MailThreadRelabel,
  type MailProvider,
  type MailProviderDefinition,
  type MailPush,
  type MailQuery,
  type MailWriteTarget,
  type MessageContent,
  type OutgoingMessage,
  listPostAddress,
  NO_LIST_HEADERS,
  type MessageListHeaders,
  type Participant,
  type SendIdentity,
  type ThreadId,
  type ThreadSummary,
} from "../../core";
import type { DraftId, MessageId } from "../../core/internal/ids";
import type { MailCallPriority } from "../../core/internal/provider";

// An in-memory MailProvider for cache and e2e tests: a label-model mailbox
// (like Gmail) whose list, search, change cursor and writes behave as the
// contract says — message-level query semantics, newest first, a `before`
// cut per message, a cursor that can be expired into a reset, and send /
// create outcomes that can be made unknown. It records every call, so a test
// can count what a fill cost.

export type FakeAttachment = {
  filename: string;
  mimeType: string;
  bytes: Uint8Array;
  contentId?: string;
  /**
   * A file the summary's hint misses (Gmail: a calendar invite under
   * `multipart/alternative`, not `multipart/mixed`): the content lists it,
   * `hasAttachments` does not count it.
   */
  missedByHint?: true;
};

export type FakeMessageInput = {
  id?: string;
  date: Date | string;
  from: Participant;
  to?: Participant[];
  subject: string;
  text?: string;
  html?: string;
  mailboxes?: MailboxId[];
  unread?: boolean;
  starred?: boolean;
  isDraft?: boolean;
  attachments?: FakeAttachment[];
  rfc822MessageId?: string;
  /** Its `Sender` header; absent: none. */
  sender?: Participant;
  /** The domains that signed it (DKIM); absent: none. */
  signedBy?: string[];
  /** Its list headers (`List-Id`, `List-Unsubscribe`, …); unsaid ones absent. */
  list?: Partial<MessageListHeaders>;
  /**
   * How far the provider's own clock (its list order, `olderThan` cut and
   * `listedAt`) sits from `date`, in ms — Gmail's receipt time vs
   * internalDate. Positive: delivered after its date (a list server's late
   * delivery, unbounded); negative: dated ahead of its delivery (keep it
   * within the fake's `listOrderSlackMs`).
   */
  providerSkewMs?: number;
};

type FakeMessage = {
  id: MessageId;
  date: Date;
  from: Participant;
  to: Participant[];
  subject: string;
  text: string | null;
  html: string | null;
  mailboxes: Set<MailboxId>;
  unread: boolean;
  starred: boolean;
  isDraft: boolean;
  attachments: (FakeAttachment & { handle: string })[];
  rfc822MessageId: string;
  sender: Participant | null;
  signedBy: string[];
  list: MessageListHeaders;
  draftId: DraftId | null;
  providerSkewMs: number;
};

type FakeThread = { id: ThreadId; version: number; messages: FakeMessage[] };

/** One provider call: its method, how many ids it carried, and the priority it asked for (`foreground` when unsaid). */
export type FakeCall = {
  method: string;
  ids: number;
  priority: MailCallPriority;
};

export type FakeMailProviderOptions = {
  /** Mailboxes besides the default roles (inbox, sent, drafts, trash, spam, important). */
  mailboxes?: Omit<Mailbox, "counts" | "color">[];
  threads?: { id?: string; messages: FakeMessageInput[] }[];
  /** At most this many changed threads per `changesSince` answer (then `more`). */
  changesPageMax?: number;
  /** The fake's declared `listOrderSlackMs` (default 0: it lists and cuts by `date`). */
  listOrderSlackMs?: number;
  /** The provider kind's id and label (default `fake`, "Fake mail"): two fakes stand for two registered providers. */
  kind?: { id: string; label: string };
  /** The connected account (default `fake-account`, `fake@example.com`). */
  account?: { accountId: string; address: string };
  /** The provider's push (default none: the cache's fallback tick). */
  push?: MailPush;
  /** The send-as identity's name and signature (default: none set; its address is the account's). */
  identity?: Pick<SendIdentity, "displayName" | "signature">;
  /**
   * Answer `hasAttachments` and the `hasAttachment` query as Gmail does
   * (a header hint and `has:attachment`): an inline `cid:` image counts.
   * The content stays exact (the image is `inline`). `"query-only"`: only
   * the query counts it, the summary is exact — Gmail's newsletter whose
   * inline images sit under `multipart/related` (no paperclip hint, yet
   * `has:attachment` lists it). Default false: exact.
   */
  inlineCountsAsAttachment?: boolean | "query-only";
};

const DEFAULT_ROLES = [
  ["inbox", "Inbox"],
  ["sent", "Sent"],
  ["drafts", "Drafts"],
  ["trash", "Trash"],
  ["spam", "Spam"],
  ["important", "Important"],
] as const;

const INBOX = roleMailboxId("inbox");
const TRASH = roleMailboxId("trash");
const SPAM = roleMailboxId("spam");
const SENT = roleMailboxId("sent");
const DRAFTS = roleMailboxId("drafts");

/** The fake provider's label colours: three pairs, clearable. */
export const FAKE_MAILBOX_COLORS: readonly MailboxColor[] = [
  { background: "#fb4c2f", text: "#ffffff" },
  { background: "#16a766", text: "#ffffff" },
  { background: "#4a86e8", text: "#ffffff" },
];

/**
 * The fake's compile: the canonical filter JSON is its provider query. It
 * refuses what every provider must refuse (a pair outside MAIL_QUERY_OPS, a
 * mailbox the account does not have) and lets a test refuse more.
 */
export function fakeCompileQuery(
  query: MailQuery,
  ctx: { mailboxes: readonly Mailbox[] },
  refuse?: (clause: { column: string; op: string }) => boolean,
): CompiledMailQuery {
  return compileCanonicalMailQuery(query, ctx, {
    label: "the fake provider",
    ...(refuse ? { refuse } : {}),
  });
}

const addr = (p: Participant) =>
  p.name ? `${p.name} <${p.address}>` : p.address;

function headerOf(mime: Uint8Array, name: string): string | null {
  const text = new TextDecoder().decode(mime);
  const end = text.search(/\r?\n\r?\n/);
  const head = end === -1 ? text : text.slice(0, end);
  const m = new RegExp(`^${name}:[ \\t]*(.*)$`, "im").exec(head);
  return m ? m[1]!.trim() : null;
}

export function createFakeMailProvider(opts: FakeMailProviderOptions = {}) {
  let clock = 1;
  /** Cursors older than this answer `reset`. */
  let historyFloor = 0;
  let nextId = 1;
  const mint = (p: string) => `${p}${nextId++}`;
  /** The change log; `relabel`: the messages a label / flag write moved, `deleted`: those deleted for good (nothing else of the thread changed). */
  const log: {
    at: number;
    thread: ThreadId | null;
    relabel?: readonly MessageId[];
    deleted?: readonly MessageId[];
  }[] = [];
  const threads = new Map<ThreadId, FakeThread>();
  const mailboxes = new Map<MailboxId, Omit<Mailbox, "counts" | "color">>();
  const colors = new Map<MailboxId, MailboxColor>();
  const calls: FakeCall[] = [];
  /** Per thread, the messages its content leaves out (`hideFromContent`). */
  const hidden = new Map<string, Set<string>>();
  const failures = new Map<string, { error: Error; after: boolean }>();
  /** Held calls (`holdNext`), by `method` and priority: each awaits its gate. */
  const holds = new Map<
    string,
    { reached: () => void; released: Promise<void> }
  >();
  const changesPageMax = opts.changesPageMax ?? Number.POSITIVE_INFINITY;
  let identity: Pick<SendIdentity, "displayName" | "signature"> =
    opts.identity ?? { displayName: null, signature: null };
  let connection:
    | { kind: "connected"; account: { accountId: string; address: string } }
    | { kind: "not-connected" | "unreachable"; message: string } = {
    kind: "connected",
    account: opts.account ?? {
      accountId: "fake-account",
      address: "fake@example.com",
    },
  };

  for (const [role, name] of DEFAULT_ROLES) {
    const id = roleMailboxId(role);
    mailboxes.set(id, { id, name, role, kind: "system", parentId: null });
  }
  for (const m of opts.mailboxes ?? []) mailboxes.set(m.id, m);

  function touch(thread: ThreadId | null, relabel?: readonly MessageId[]) {
    clock++;
    if (thread) {
      const t = threads.get(thread);
      if (t) t.version = clock;
    }
    log.push({ at: clock, thread, ...(relabel ? { relabel } : {}) });
  }

  /** Deletes whole threads for good, as a provider emptying its trash does; records the changes. */
  function purge(ids: readonly ThreadId[]) {
    for (const id of ids) {
      const t = threads.get(id);
      if (!t) throw new Error(`fake mail: no thread ${id}`);
      threads.delete(id);
      clock++;
      log.push({ at: clock, thread: id, deleted: t.messages.map((m) => m.id) });
    }
  }

  /** Deletes one message of a thread for good, others left; records the change. */
  function deleteMessage(id: string) {
    for (const t of threads.values()) {
      const m = t.messages.find((x) => x.id === id);
      if (!m) continue;
      if (t.messages.length === 1) return purge([t.id]);
      t.messages = t.messages.filter((x) => x !== m);
      t.version = ++clock;
      log.push({ at: clock, thread: t.id, deleted: [m.id] });
      return;
    }
    throw new Error(`fake mail: no message ${id}`);
  }

  /**
   * Every message's skew by id, kept past its deletion: `listedAt` answers
   * from a summary's facts, which may name a message deleted since.
   */
  const skews = new Map<MessageId, number>();

  function toMessage(input: FakeMessageInput): FakeMessage {
    const id = toMessageId(input.id ?? mint("m"));
    skews.set(id, input.providerSkewMs ?? 0);
    return {
      id,
      date: new Date(input.date),
      from: input.from,
      to: input.to ?? [],
      subject: input.subject,
      text: input.text ?? null,
      html: input.html ?? null,
      mailboxes: new Set(input.mailboxes ?? [INBOX]),
      unread: input.unread ?? false,
      starred: input.starred ?? false,
      isDraft: input.isDraft ?? false,
      attachments: (input.attachments ?? []).map((a) => ({
        ...a,
        handle: mint("att"),
      })),
      rfc822MessageId: input.rfc822MessageId ?? `<${mint("rfc")}@fake>`,
      sender: input.sender ?? null,
      signedBy: [...(input.signedBy ?? [])],
      list: { ...NO_LIST_HEADERS, ...input.list },
      draftId: null,
      providerSkewMs: input.providerSkewMs ?? 0,
    };
  }

  /** Adds a message to a thread (a new one when `thread` is null); records the change. */
  function deliver(thread: string | null, input: FakeMessageInput) {
    const id = threadIdKind.key(thread ?? mint("t"));
    let t = threads.get(id);
    if (!t) {
      t = { id, version: clock, messages: [] };
      threads.set(id, t);
    }
    const m = toMessage(input);
    t.messages.push(m);
    t.messages.sort((a, b) => a.date.getTime() - b.date.getTime());
    touch(id);
    return { threadId: id, messageId: m.id };
  }

  for (const t of opts.threads ?? []) {
    const id = t.id ?? null;
    let at: string | null = id;
    for (const m of t.messages) at = deliver(at, m).threadId;
  }

  /** An inline `cid:` image is part of the body: the reader lists it as no file. */
  const isInline = (a: FakeAttachment) => a.contentId !== undefined;
  /** Whether the message carries a file the reader lists. */
  const hasFiles = (m: FakeMessage) =>
    m.attachments.some(
      (a) =>
        a.missedByHint !== true &&
        (opts.inlineCountsAsAttachment === true || !isInline(a)),
    );
  /** What the `hasAttachment` query matches. */
  const queryHasFiles = (m: FakeMessage) =>
    opts.inlineCountsAsAttachment === "query-only"
      ? m.attachments.length > 0
      : hasFiles(m);

  function row(m: FakeMessage) {
    return {
      mailboxes: [...m.mailboxes],
      unread: m.unread,
      starred: m.starred,
      hasAttachment: queryHasFiles(m),
      date: m.date,
      from: addr(m.from),
      to: m.to.map(addr).join(", "),
      subject: m.subject,
      query: [m.subject, addr(m.from), ...m.to.map(addr), m.text ?? ""].join(
        "\n",
      ),
    };
  }

  function summary(t: FakeThread): ThreadSummary {
    return deriveThreadSummary({
      id: t.id,
      version: threadVersion(String(t.version)),
      messages: t.messages.map((m) => ({
        id: m.id,
        date: m.date,
        from: m.from,
        to: m.to,
        subject: m.subject,
        snippet: (m.text ?? "").slice(0, 120),
        mailboxes: [...m.mailboxes],
        unread: m.unread,
        starred: m.starred,
        isDraft: m.isDraft,
        hasAttachments: hasFiles(m),
        list: m.list,
      })),
    });
  }

  function content(m: FakeMessage): MessageContent {
    return {
      id: m.id,
      from: m.from,
      to: m.to,
      cc: [],
      bcc: [],
      replyTo: [],
      sender: m.sender,
      listPost: listPostAddress(m.list.listPost, m.list.listId),
      signedBy: [...m.signedBy],
      subject: m.subject,
      date: m.date,
      rfc822MessageId: m.rfc822MessageId,
      inReplyTo: null,
      references: [],
      mailboxes: [...m.mailboxes].sort(),
      unread: m.unread,
      starred: m.starred,
      isDraft: m.isDraft,
      text: m.text === null ? null : { content: m.text, unknownCharset: null },
      html: m.html === null ? null : { content: m.html, unknownCharset: null },
      reaction: null,
      attachments: m.attachments.map((a, i) => ({
        ref: { messageId: m.id, partId: String(i + 1), handle: a.handle },
        filename: a.filename,
        mimeType: a.mimeType,
        size: a.bytes.byteLength,
        contentId: a.contentId ?? null,
        inline: isInline(a),
      })),
    };
  }

  async function call<T>(
    method: string,
    ids: number,
    o: MailCallOptions | undefined,
    run: () => T,
  ): Promise<T> {
    o?.signal?.throwIfAborted();
    const priority = o?.priority ?? "foreground";
    calls.push({ method, ids, priority });
    const hold = holds.get(`${method}\0${priority}`);
    if (hold) {
      holds.delete(`${method}\0${priority}`);
      hold.reached();
      await hold.released;
    }
    const fail = failures.get(method);
    if (fail) {
      failures.delete(method);
      if (fail.after) run();
      throw fail.error;
    }
    return run();
  }

  /**
   * Each target's listed messages (a write acts on those only, and moves
   * only their mailboxes and flags), its thread touched once as a relabel.
   */
  function eachMessage(
    targets: readonly MailWriteTarget[],
    fn: (m: FakeThread["messages"][number]) => void,
  ) {
    for (const target of targets) {
      const t = threads.get(target.thread);
      if (!t) throw new Error(`fake mail: no thread ${target.thread}`);
      const want = new Set<string>(target.messages);
      const moved = t.messages.filter((m) => want.has(m.id));
      moved.forEach(fn);
      touch(
        t.id,
        moved.map((m) => m.id),
      );
    }
  }

  const findRfc = (rfc: string) => {
    for (const t of threads.values())
      for (const m of t.messages)
        if (m.rfc822MessageId === rfc) return { t, m };
    return null;
  };

  function store(m: OutgoingMessage, draft: boolean, existing: DraftId | null) {
    assertOutgoingMessageId(m);
    const subject = headerOf(m.mime, "Subject") ?? "";
    const from = headerOf(m.mime, "From") ?? "me@fake";
    const text = new TextDecoder().decode(m.mime).split(/\r?\n\r?\n/)[1] ?? "";
    if (existing) {
      for (const t of threads.values()) {
        t.messages = t.messages.filter((x) => x.draftId !== existing);
      }
    }
    const { threadId, messageId } = deliver(m.threadId, {
      date: new Date(clock * 1000),
      from: { name: null, address: from },
      subject,
      text,
      mailboxes: [draft ? DRAFTS : SENT],
      isDraft: draft,
      rfc822MessageId: m.rfc822MessageId,
    });
    const msg = threads
      .get(threadId)!
      .messages.find((x) => x.id === messageId)!;
    if (draft) msg.draftId = existing ?? toDraftId(mint("d"));
    return { threadId, messageId, draftId: msg.draftId };
  }

  const provider: MailProvider = {
    listMessages: (query, page, o) =>
      call("listMessages", 0, o, () => {
        const filter = decodeCanonicalMailQuery(query);
        const providerAt = (m: FakeMessage) =>
          m.date.getTime() + m.providerSkewMs;
        const cut = page.olderThan === null ? null : page.olderThan.getTime();
        const hits = [...threads.values()]
          .flatMap((t) => t.messages.map((m) => ({ t, m })))
          .filter(
            ({ m }) =>
              (cut === null || providerAt(m) < cut) &&
              (filter === undefined ||
                matchesFilter(row(m), filter, MAIL_QUERY_COLUMNS)),
          )
          .sort(
            (a, b) =>
              providerAt(b.m) - providerAt(a.m) || (a.m.id < b.m.id ? 1 : -1),
          );
        const offset = page.cursor === null ? 0 : Number(page.cursor);
        const slice = hits.slice(offset, offset + page.limit);
        return {
          hits: slice.map(({ t, m }) => ({ thread: t.id, message: m.id })),
          next:
            offset + page.limit < hits.length
              ? listCursor(String(offset + page.limit))
              : null,
        };
      }),
    getThreads: (ids, o) =>
      call("getThreads", ids.length, o, () =>
        ids.map((id) => {
          const t = threads.get(id);
          return t
            ? { id, kind: "found" as const, summary: summary(t) }
            : { id, kind: "gone" as const };
        }),
      ),
    getThreadContent: (id, o) =>
      call("getThreadContent", 1, o, () => {
        const t = threads.get(id);
        if (!t) return { kind: "gone" as const };
        return {
          kind: "found" as const,
          content: {
            id,
            version: threadVersion(String(t.version)),
            messages: t.messages
              .filter((m) => !hidden.get(id)?.has(m.id))
              .map(content),
          },
        };
      }),
    getMessageContent: (thread, message, o) =>
      call("getMessageContent", 1, o, () => {
        const m = threads.get(thread)?.messages.find((x) => x.id === message);
        if (!m) return { kind: "gone" as const };
        return {
          kind: "found" as const,
          content: {
            id: thread,
            version: threadVersion(String(threads.get(thread)!.version)),
            messages: [content(m)],
          },
        };
      }),
    getAttachment: (ref, o) =>
      call("getAttachment", 1, o, () => {
        for (const t of threads.values())
          for (const m of t.messages)
            for (const a of m.attachments)
              if (m.id === ref.messageId && a.handle === ref.handle)
                return a.bytes;
        throw new Error(`fake mail: no attachment ${ref.handle}`);
      }),
    listMailboxes: (o) =>
      call("listMailboxes", 0, o, () =>
        [...mailboxes.values()].map((mb) => {
          const inBox = [...threads.values()].filter((t) =>
            t.messages.some((m) => m.mailboxes.has(mb.id)),
          );
          return {
            ...mb,
            counts: {
              threads: inBox.length,
              unread: inBox.filter((t) => t.messages.some((m) => m.unread))
                .length,
            },
            color: colors.get(mb.id) ?? null,
          };
        }),
      ),
    findMessage: (rfc, o) =>
      call("findMessage", 0, o, () => {
        const hit = findRfc(rfc);
        return hit
          ? { kind: "found" as const, messageId: hit.m.id, threadId: hit.t.id }
          : { kind: "absent" as const };
      }),
    currentCursor: (o) =>
      call("currentCursor", 0, o, () => changeCursor(String(clock))),
    changesSince: (cursor, o) =>
      call("changesSince", 0, o, (): MailChanges => {
        const since = Number(cursor);
        if (!Number.isInteger(since) || since < historyFloor)
          return { kind: "reset" };
        const after = log.filter((e) => e.at > since);
        // Per thread in the page: re-read, or relabeled (every change a
        // label / flag write) with the messages it moved and its version, or
        // deletions only.
        const changed = new Map<
          ThreadId,
          {
            reread: boolean;
            at: number;
            messages: Set<MessageId>;
            deleted: Set<MessageId>;
          }
        >();
        let upTo = clock;
        for (const e of after) {
          if (!e.thread) continue;
          let c = changed.get(e.thread);
          if (!c) {
            if (changed.size >= changesPageMax) {
              upTo = e.at - 1;
              break;
            }
            c = {
              reread: false,
              at: e.at,
              messages: new Set(),
              deleted: new Set(),
            };
            changed.set(e.thread, c);
          }
          c.at = e.at;
          if (e.relabel) for (const m of e.relabel) c.messages.add(m);
          else if (e.deleted) for (const m of e.deleted) c.deleted.add(m);
          else c.reread = true;
        }
        for (const c of changed.values())
          if (
            c.deleted.size > 0 &&
            [...c.messages].some((m) => !c.deleted.has(m))
          )
            c.reread = true;
        const relabeled: MailThreadRelabel[] = [];
        for (const [id, c] of changed) {
          const t = threads.get(id);
          if (c.reread || c.deleted.size > 0 || !t) continue;
          relabeled.push({
            thread: id,
            version: threadVersion(String(c.at)),
            messages: t.messages
              .filter((m) => c.messages.has(m.id))
              .map((m) => ({
                id: m.id,
                mailboxes: [...m.mailboxes].sort(),
                unread: m.unread,
                starred: m.starred,
              })),
          });
        }
        return {
          kind: "changes",
          threads: [...changed].filter(([, c]) => c.reread).map(([id]) => id),
          relabeled,
          deletions: [...changed]
            .filter(([, c]) => !c.reread && c.deleted.size > 0)
            .map(([thread, c]) => ({ thread, messages: [...c.deleted] })),
          mailboxes: after.some((e) => e.at <= upTo) ? "changed" : "unchanged",
          next: changeCursor(String(upTo)),
          more: upTo < clock,
        };
      }),
    archive: (targets, o) =>
      call("archive", targets.length, o, () =>
        eachMessage(targets, (m) => m.mailboxes.delete(INBOX)),
      ),
    moveToInbox: (targets, o) =>
      call("moveToInbox", targets.length, o, () =>
        eachMessage(targets, (m) => {
          m.mailboxes.delete(TRASH);
          m.mailboxes.delete(SPAM);
          m.mailboxes.add(INBOX);
        }),
      ),
    trash: (targets, o) =>
      call("trash", targets.length, o, () =>
        eachMessage(targets, (m) => {
          m.mailboxes.delete(INBOX);
          m.mailboxes.add(TRASH);
        }),
      ),
    untrash: (targets, o) =>
      call("untrash", targets.length, o, () =>
        eachMessage(targets, (m) => m.mailboxes.delete(TRASH)),
      ),
    setFlags: (targets, flags, o) =>
      call("setFlags", targets.length, o, () =>
        eachMessage(targets, (m) => {
          if (flags.unread !== undefined) m.unread = flags.unread;
          if (flags.starred !== undefined) m.starred = flags.starred;
        }),
      ),
    setMailboxes: (targets, change, o) =>
      call("setMailboxes", targets.length, o, () =>
        eachMessage(targets, (m) => {
          for (const b of change.remove) m.mailboxes.delete(b);
          for (const b of change.add) {
            if (!mailboxes.has(b))
              throw new Error(`fake mail: no mailbox ${b}`);
            m.mailboxes.add(b);
          }
        }),
      ),
    createMailbox: (m, o) =>
      call("createMailbox", 0, o, () => {
        const id = nativeMailboxId(mint("Label_"));
        const mb = {
          id,
          name: m.name,
          role: null,
          kind: "user" as const,
          parentId: m.parentId,
        };
        mailboxes.set(id, mb);
        touch(null);
        return { ...mb, counts: null, color: null };
      }),
    renameMailbox: (id, name, o) =>
      call("renameMailbox", 0, o, () => {
        const mb = mailboxes.get(id);
        if (!mb) throw new Error(`fake mail: no mailbox ${id}`);
        mailboxes.set(id, { ...mb, name });
        touch(null);
      }),
    moveMailbox: (id, parentId, o) =>
      call("moveMailbox", 0, o, () => {
        const mb = mailboxes.get(id);
        if (!mb) throw new Error(`fake mail: no mailbox ${id}`);
        for (
          let at = parentId;
          at !== null;
          at = mailboxes.get(at)?.parentId ?? null
        ) {
          if (at === id)
            throw new MailRefusedError(
              `fake mail: ${id} cannot move under itself`,
            );
        }
        mailboxes.set(id, { ...mb, parentId });
        touch(null);
      }),
    setMailboxColor: (id, color, o) =>
      call("setMailboxColor", 0, o, () => {
        if (!mailboxes.has(id)) throw new Error(`fake mail: no mailbox ${id}`);
        if (color === null) colors.delete(id);
        else colors.set(id, color);
        touch(null);
      }),
    deleteMailbox: (id, o) =>
      call("deleteMailbox", 0, o, () => {
        const gone = mailboxes.get(id);
        if (!gone) throw new Error(`fake mail: no mailbox ${id}`);
        // Its sub-mailboxes move up to its parent (the contract).
        for (const mb of mailboxes.values()) {
          if (mb.parentId === id)
            mailboxes.set(mb.id, { ...mb, parentId: gone.parentId });
        }
        mailboxes.delete(id);
        colors.delete(id);
        for (const t of threads.values())
          for (const m of t.messages) m.mailboxes.delete(id);
        touch(null);
      }),
    saveDraft: (m, existing, o) =>
      call("saveDraft", 0, o, () => {
        const r = store(m, true, existing);
        return {
          draftId: r.draftId!,
          messageId: r.messageId,
          threadId: r.threadId,
        };
      }),
    findDraft: (id, o) =>
      call("findDraft", 0, o, () => {
        for (const t of threads.values())
          for (const m of t.messages)
            if (m.id === id && m.draftId !== null)
              return { kind: "found" as const, draftId: m.draftId };
        return { kind: "absent" as const };
      }),
    deleteDraft: (id, o) =>
      call("deleteDraft", 0, o, () => {
        for (const t of threads.values()) {
          const before = t.messages.length;
          t.messages = t.messages.filter((x) => x.draftId !== id);
          if (t.messages.length !== before) touch(t.id);
          if (t.messages.length === 0) threads.delete(t.id);
        }
      }),
    send: (m, o) =>
      call("send", 0, o, () => {
        const r = store(m, false, null);
        return { messageId: r.messageId, threadId: r.threadId };
      }),
    sendIdentity: (address, o) =>
      call("sendIdentity", 0, o, () => ({
        address,
        displayName: identity.displayName,
        signature: identity.signature,
      })),
  };

  const definition: MailProviderDefinition = {
    id: opts.kind?.id ?? "fake",
    label: opts.kind?.label ?? "Fake mail",
    capabilities: {
      mailboxModel: "labels",
      mailboxDefinitions: "in-changes",
      listOrderSlackMs: opts.listOrderSlackMs ?? 0,
      mailboxColors: { palette: FAKE_MAILBOX_COLORS, clearable: true },
    },
    push: opts.push ?? null,
    compileQuery: (q, ctx) => fakeCompileQuery(q, ctx),
    listedAt: (m) => {
      const skew = skews.get(m.id);
      if (skew === undefined) {
        throw new Error(
          `fake mail: listedAt of a message it never held (${m.id})`,
        );
      }
      return new Date(m.date.getTime() + skew);
    },
    open: () => provider,
    connectedAccount: () => {
      return Promise.resolve(
        connection.kind === "connected"
          ? { kind: "connected" as const, ...connection.account }
          : connection,
      );
    },
  };

  return {
    definition,
    provider,
    /** Changes the send-as identity's name and signature (as if edited in the provider's settings). */
    setIdentity(next: Pick<SendIdentity, "displayName" | "signature">) {
      identity = next;
    },
    /** Every call made, in order: the method and how many thread ids it carried. */
    calls,
    deliver,
    purge,
    deleteMessage,
    /**
     * From now on `thread`'s content (`getThreadContent`) leaves out these
     * messages, which its summary still lists: a provider whose two answers
     * keep disagreeing. None: it holds them all again.
     */
    hideFromContent(thread: string, messages: readonly string[]) {
      hidden.set(thread, new Set(messages));
    },
    /** Write targets naming every message of each thread (a test's change made elsewhere). */
    targets(ids: readonly ThreadId[]): MailWriteTarget[] {
      return ids.map((id) => {
        const t = threads.get(id);
        if (!t) throw new Error(`fake mail: no thread ${id}`);
        return { thread: id, messages: t.messages.map((m) => m.id) };
      });
    },
    /** Every cursor minted up to now answers `reset` from here on (Gmail's 404). */
    expireHistory() {
      historyFloor = clock + 1;
      touch(null);
    },
    /**
     * The next call of `method` throws `error` — before doing anything, or
     * after doing it (`after: true`: the send that landed though the answer
     * was lost).
     */
    failNext(
      method: keyof MailProvider,
      error: Error,
      o: { after?: boolean } = {},
    ) {
      failures.set(method, { error, after: o.after ?? false });
    },
    /**
     * The next call of `method` at `priority` waits until `release()` — a
     * provider call that takes its time (Gmail's pacer, a slow answer).
     * `reached` resolves once that call is made (and waiting).
     */
    holdNext(
      method: keyof MailProvider,
      priority: MailCallPriority,
    ): { reached: Promise<void>; release: () => void } {
      let reached!: () => void;
      let release!: () => void;
      const reachedP = new Promise<void>((r) => (reached = r));
      const released = new Promise<void>((r) => (release = r));
      holds.set(`${method}\0${priority}`, { reached, released });
      return { reached: reachedP, release };
    },
    /**
     * Disconnects the account (`connectedAccount` answers not-connected),
     * makes the connection uncheckable (`"unreachable"`: offline), or
     * reconnects it.
     */
    setConnected(connected: boolean | "unreachable") {
      connection =
        connected === true
          ? {
              kind: "connected",
              account: opts.account ?? {
                accountId: "fake-account",
                address: "fake@example.com",
              },
            }
          : connected === "unreachable"
            ? { kind: "unreachable", message: "the fake connection is offline" }
            : {
                kind: "not-connected",
                message: "the fake account is disconnected",
              };
    },
    /** A lost answer on a send / create, as a provider reports it. */
    outcomeUnknown: (what: string) =>
      new MailOutcomeUnknownError(what, new Error("connection reset")),
  };
}

export type FakeMailProvider = ReturnType<typeof createFakeMailProvider>;
