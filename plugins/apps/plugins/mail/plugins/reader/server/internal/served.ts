import { attachmentReads } from "@plugins/infra/plugins/attachments/server";
import { endpointPath } from "@plugins/infra/plugins/endpoints/server";
import { serveValue } from "@plugins/network/plugins/live/server";
import {
  mailCache,
  mailCacheReads,
  MailThreadUnavailableError,
  onMailThreadsChanged,
  type MailThreadRead,
} from "@plugins/apps/plugins/mail/plugins/cache/server";
import {
  inlineImageToken,
  mailImageProxy,
  mailInlineImages,
  mailMessage,
  mailThread,
  type ReaderInlineImage,
  type ReaderMessage,
  type ReaderReaction,
  type ReaderThread,
} from "../../core";
import { messagePreview, remoteImageUrls, renderMailHtml } from "./render";
import { htmlHistoryAt, paintsOwnColours, textHistoryAt } from "./history";
import { readPart } from "./routes";
import {
  readMessage,
  threadMessage,
  type SourceMessage,
  type SourcePart,
} from "./message";
import { foldReactions } from "./reactions";
import { signMail } from "./sign";

/** A message's inline parts (`cid:` images), one per Content-ID, in order — the `inlineImages` order. */
function inlineParts(m: SourceMessage): SourcePart[] {
  const seen = new Set<string>();
  return m.attachments.filter((a) => {
    if (a.contentId === null || seen.has(a.contentId)) return false;
    seen.add(a.contentId);
    return true;
  });
}

/** One message as the reader draws it: its body made safe to frame, every URL signed. */
async function readerMessage(
  threadId: string,
  m: SourceMessage,
  reactions: ReaderReaction[] = [],
): Promise<ReaderMessage> {
  const raw = m.html?.content ?? null;
  let html: string | null = null;
  const inlineImages: ReaderInlineImage[] = [];
  if (raw !== null) {
    const images = new Map<string, string>();
    await Promise.all(
      remoteImageUrls(raw).map(async (u) => {
        const sig = await signMail("image", [u]);
        images.set(u, endpointPath(mailImageProxy, { sig }, { u }));
      }),
    );
    // Each inline part as a token the page resolves over its own
    // transport (`inlineImageToken`): a route written here would load
    // from the page's server, which an in-browser host is not.
    const inline = new Map<string, string>();
    for (const a of inlineParts(m)) {
      const sig = await signMail("inline", [threadId, m.id, a.partId]);
      inline.set(a.contentId!, inlineImageToken(inlineImages.length));
      inlineImages.push({ partId: a.partId, sig });
    }
    html = renderMailHtml(raw, {
      image: (u) => images.get(u) ?? null,
      inline: (cid) => inline.get(cid) ?? null,
    });
  }
  const text = m.text?.content ?? null;
  return {
    id: m.id,
    from: m.from,
    to: m.to,
    cc: m.cc,
    replyTo: m.replyTo,
    sender: m.sender,
    listPost: m.listPost,
    signedBy: [...m.signedBy],
    subject: m.subject,
    rfc822MessageId: m.rfc822MessageId,
    date: m.date === null ? null : m.date.toISOString(),
    unread: m.unread,
    starred: m.starred,
    isDraft: m.isDraft,
    mailboxes: [...m.mailboxes],
    preview: messagePreview(m.text?.content ?? null, raw),
    text,
    html,
    historyAt:
      html !== null
        ? htmlHistoryAt(html)
        : text !== null
          ? textHistoryAt(text)
          : null,
    paintsOwnColours: html !== null && paintsOwnColours(html),
    inlineImages,
    unknownCharset: m.html?.unknownCharset ?? m.text?.unknownCharset ?? null,
    attachments: m.attachments.map((a) => ({
      partId: a.partId,
      filename: a.filename,
      mimeType: a.mimeType,
      size: a.size,
      inline: a.inline,
    })),
    reactions,
  };
}

/** The thread as the reader draws it: every body made safe to frame, every URL signed. */
export async function readerThread(
  read: MailThreadRead,
): Promise<ReaderThread> {
  const { summary, content } = read;
  const threadId = content.id as string;
  const messages = await Promise.all(
    foldReactions(content.messages.map(threadMessage)).map((f) =>
      readerMessage(threadId, f.message, f.reactions),
    ),
  );
  return {
    id: threadId,
    subject: summary.subject,
    mailboxes: [...summary.mailboxes],
    unread: summary.unread,
    messages,
  };
}

/**
 * One thread as the reader opens it, from the Mail cache (its stored body,
 * else the provider), re-read whenever the cache learns the thread moved.
 */
export const mailThreadServed = serveValue(mailThread, {
  source: "external",
  changes: "notified",
  // The cache's tables and its providers' (the cache tells this value,
  // onMailThreadsChanged, when a thread moved).
  reads: mailCacheReads,
  loader: async ({ id }) => {
    try {
      return await readerThread(await mailCache.thread(id));
    } catch (err) {
      if (err instanceof MailThreadUnavailableError) {
        throw mailThread.refuse(err.reason, err.message);
      }
      throw err;
    }
  },
  throttleMs: 500,
});

/**
 * One message as the attachment pane reads it: a message of the thread, or
 * one attached to another, parsed from its part (`readMessage`). Re-read
 * whenever the cache learns the thread moved, like the thread itself.
 */
export const mailMessageServed = serveValue(mailMessage, {
  source: "external",
  changes: "notified",
  // The cache's tables and its providers' (the cache tells this value,
  // onMailThreadsChanged, when a thread moved), and infra/attachments' rows
  // an attached message's part is kept in (`readPart`) — notified, never
  // routed: a part's attachment id is derived from the part, whose bytes
  // never change.
  reads: () => {
    const cache = mailCacheReads();
    return {
      ...cache,
      notified: {
        relations: [...cache.notified.relations, ...attachmentReads.tables],
        reason: `${cache.notified.reason}; an attached message's part kept in infra/attachments (readPart), under an id derived from the part whose bytes never change — ${attachmentReads.reason}`,
      },
    };
  },
  loader: async ({ threadId, messageId }) => {
    try {
      return await readerMessage(
        threadId,
        await readMessage(threadId, messageId),
      );
    } catch (err) {
      if (err instanceof MailThreadUnavailableError) {
        throw mailMessage.refuse(err.reason, err.message);
      }
      throw err;
    }
  },
});

/** `bytes` as a `data:` URL of `mime` — only an image type; anything else draws nothing. */
function dataUrl(bytes: Uint8Array, mime: string): string {
  if (!/^image\/[\w.+-]+$/i.test(mime)) return "";
  // `btoa` over chunks: portable (a browser host has no Buffer), and no
  // spread of a whole image into one call's arguments.
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return `data:${mime};base64,${btoa(binary)}`;
}

/**
 * One message's inline images as `data:` URLs (`mailInlineImages`), for a
 * reader no URL of this server reaches.
 */
export const mailInlineImagesServed = serveValue(mailInlineImages, {
  source: "external",
  // Read through the cache like the thread itself: re-read when the cache
  // says the thread moved.
  changes: "notified",
  // The cache's tables and its providers' (the cache tells this value,
  // onMailThreadsChanged, when a thread moved), and infra/attachments' rows
  // each part is kept in (`readPart`) — notified, never routed: a part's
  // attachment id is derived from the part and its bytes never change, so
  // no write there changes an answer (a swept row only sends the next read
  // back to the provider, for the same bytes).
  reads: () => {
    const cache = mailCacheReads();
    return {
      ...cache,
      notified: {
        relations: [...cache.notified.relations, ...attachmentReads.tables],
        reason: `${cache.notified.reason}; parts kept in infra/attachments (readPart), under an id derived from the part whose bytes never change — ${attachmentReads.reason}`,
      },
    };
  },
  loader: async ({ threadId, messageId }) => {
    try {
      const m = await readMessage(threadId, messageId);
      const srcs = await Promise.all(
        inlineParts(m).map(async (a) => {
          const part = await readPart(threadId, messageId, a.partId);
          return dataUrl(part.bytes, part.mime);
        }),
      );
      return { srcs };
    } catch (err) {
      if (err instanceof MailThreadUnavailableError) {
        throw mailInlineImages.refuse(err.reason, err.message);
      }
      throw err;
    }
  },
});

onMailThreadsChanged((ids) => {
  if (ids === undefined) mailThreadServed.notifyEverySubscribed();
  else for (const id of ids) mailThreadServed.notify({ id });
  // The attachment panes open: a handful, re-read whole.
  mailMessageServed.notifyEverySubscribed();
  // Only the open messages' images are subscribed: a handful, re-read whole.
  mailInlineImagesServed.notifyEverySubscribed();
});
