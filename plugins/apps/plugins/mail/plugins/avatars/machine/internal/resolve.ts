import { z } from "zod";
import { and, asc, eq, exists, isNull, notExists, or, sql } from "drizzle-orm";
import { db } from "@plugins/database/server";
import { defineJob } from "@plugins/infra/plugins/jobs/server";
import {
  createAttachment,
  getAttachment,
} from "@plugins/infra/plugins/attachments/server";
import {
  isUnreachableError,
  safeFetch,
  SsrfError,
} from "@plugins/infra/plugins/safe-fetch/server";
import {
  awakeTimeoutSignal,
  wallNow,
} from "@plugins/packages/plugins/deadline/core";
import { googleApisService } from "@plugins/auth/plugins/google/server";
import { addressDomainOf } from "../../core";
import {
  _mailAvatarContacts,
  _mailAvatarDomains,
  _mailAvatars,
  _mailAvatarSync,
  _mailContacts,
  mailAvatarAttachments,
  type MailAvatarSyncOutcome,
} from "../../server";
import { bimiRecordName, isSafeBimiSvg, parseBimiRecords } from "./bimi";
import { resolveTxtOverHttps } from "@plugins/integrations/plugins/cloudflare/server";
import { photoUrlAtSize, type DirectoryEntry } from "./people";

/** Addresses resolved per run: each may take a photo fetch, a DNS read and a logo fetch (10 s bounds each), inside `seconds`' 2 minutes. */
const RESOLVE_BATCH = 4;
/** The pixel size a contact photo is fetched at: the reader's 32 px disc at 3x. */
const PHOTO_PX = 96;
const PHOTO_BYTES_MAX = 512 * 1024;
/** BIMI logos are SVG Tiny PS: a few KB. */
const LOGO_BYTES_MAX = 64 * 1024;
/** A domain's BIMI answer is re-read this long after it was (a brand may add or change its logo; DNS has no change signal). */
const BIMI_RECHECK_MS = 30 * 24 * 3600_000;
export const SYNC_ID = "contacts";

/** Records the contacts sync's outcome. */
export async function recordSync(
  outcome: MailAvatarSyncOutcome,
): Promise<void> {
  const at = new Date();
  await db
    .insert(_mailAvatarSync)
    .values({ sync: SYNC_ID, outcome, at })
    .onConflictDoUpdate({ target: _mailAvatarSync.sync, set: { outcome, at } });
}

/**
 * Replaces the People index with `index`, then marks pending every drawn
 * address whose People photo it changes: a contact photo that is new or
 * moved, or a People picture whose contact (or photo) is gone.
 */
export async function replaceContactsIndex(
  index: ReadonlyMap<string, string>,
): Promise<void> {
  const rows = [...index].map(([address, photoUrl]) => ({ address, photoUrl }));
  // No transaction: a resolve running between these writes reads a partial
  // index and settles an address on its logo; the last write marks it wanted
  // again, so the drain after this sync puts it right.
  await db.delete(_mailAvatarContacts);
  for (let i = 0; i < rows.length; i += 1000)
    await db.insert(_mailAvatarContacts).values(rows.slice(i, i + 1000));
  const contact = (extra: ReturnType<typeof sql> | undefined) =>
    db
      .select({ one: sql`1` })
      .from(_mailAvatarContacts)
      .where(and(eq(_mailAvatarContacts.address, _mailAvatars.id), extra));
  await db
    .update(_mailAvatars)
    .set({ checkedAt: null })
    .where(
      or(
        exists(
          contact(
            sql`(${_mailAvatars.source} IS DISTINCT FROM 'people' OR ${_mailAvatars.sourceUrl} IS DISTINCT FROM ${_mailAvatarContacts.photoUrl})`,
          ),
        ),
        and(eq(_mailAvatars.source, "people"), notExists(contact(undefined))),
      ),
    );
}

/**
 * Replaces the People directory (every contact address, with its name):
 * each batch upserted, then every address the read no longer names deleted
 * (one array parameter). No transaction: a suggestion read between the
 * statements sees a mix of the old and new directory — each row true of
 * one of them — never an empty one.
 */
export async function replaceContactsDirectory(
  directory: ReadonlyMap<string, DirectoryEntry>,
): Promise<void> {
  const rows = [...directory].map(([address, e]) => ({
    address,
    name: e.name,
    saved: e.saved,
  }));
  for (let i = 0; i < rows.length; i += 1000)
    await db
      .insert(_mailContacts)
      .values(rows.slice(i, i + 1000))
      .onConflictDoUpdate({
        target: _mailContacts.address,
        set: {
          name: sql`excluded.name`,
          saved: sql`excluded.saved`,
        },
      });
  await db
    .delete(_mailContacts)
    .where(
      sql`${_mailContacts.address} <> all(${sql.param(rows.map((r) => r.address))}::text[])`,
    );
}

/**
 * Resolves the next few wanted addresses; answers whether more may wait.
 * Each: its contact's photo (fetched only when its URL moved), else its
 * domain's BIMI logo, else none — recorded with when it was checked.
 */
async function resolveBatch(): Promise<boolean> {
  const pending = await db
    .select({
      address: _mailAvatars.id,
      attachmentId: _mailAvatars.attachmentId,
      source: _mailAvatars.source,
      sourceUrl: _mailAvatars.sourceUrl,
    })
    .from(_mailAvatars)
    .where(isNull(_mailAvatars.checkedAt))
    .orderBy(asc(_mailAvatars.id))
    .limit(RESOLVE_BATCH);
  for (const row of pending) await resolveAddress(row);
  return pending.length === RESOLVE_BATCH;
}

interface PendingRow {
  address: string;
  attachmentId: string | null;
  source: string | null;
  sourceUrl: string | null;
}

async function resolveAddress(row: PendingRow): Promise<void> {
  const [contact] = await db
    .select({ photoUrl: _mailAvatarContacts.photoUrl })
    .from(_mailAvatarContacts)
    .where(eq(_mailAvatarContacts.address, row.address));
  if (contact !== undefined) {
    if (
      row.source === "people" &&
      row.sourceUrl === contact.photoUrl &&
      row.attachmentId !== null
    ) {
      await settle(row.address, {
        attachmentId: row.attachmentId,
        source: "people",
        sourceUrl: contact.photoUrl,
      });
      return;
    }
    const photo = await fetchContactPhoto(row.address, contact.photoUrl);
    if (photo !== null) {
      await settle(row.address, {
        attachmentId: photo,
        source: "people",
        sourceUrl: contact.photoUrl,
      });
      return;
    }
  }
  const domain = addressDomainOf(row.address);
  const logo = domain === null ? null : await domainLogo(domain);
  await settle(row.address, {
    attachmentId: logo,
    source: logo === null ? null : "bimi",
    // The contact photo that would not load: the next contacts sync sees a
    // People photo not drawn, and tries it again.
    sourceUrl: contact?.photoUrl ?? null,
  });
}

async function settle(
  address: string,
  set: {
    attachmentId: string | null;
    source: "people" | "bimi" | null;
    sourceUrl: string | null;
  },
): Promise<void> {
  await db
    .update(_mailAvatars)
    .set({ ...set, checkedAt: new Date() })
    .where(eq(_mailAvatars.id, address));
  await mailAvatarAttachments.set(
    address,
    set.attachmentId === null ? [] : [set.attachmentId],
  );
}

/** A contact's photo stored as an attachment, or null (logged) when Google would not serve it. */
async function fetchContactPhoto(
  address: string,
  photoUrl: string,
): Promise<string | null> {
  const res = await googleApisService.fetch(
    new Request(photoUrlAtSize(photoUrl, PHOTO_PX), {
      signal: awakeTimeoutSignal(15_000),
    }),
  );
  const mime = res.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
  if (!res.ok || !mime.startsWith("image/")) {
    console.warn(
      `[mail-avatars] contact photo for ${address} not loaded: ${res.status} ${mime}`,
    );
    return null;
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength === 0 || bytes.byteLength > PHOTO_BYTES_MAX) {
    console.warn(
      `[mail-avatars] contact photo for ${address} refused: ${bytes.byteLength} bytes`,
    );
    return null;
  }
  const ext = mime.split("/")[1] ?? "img";
  return (await createAttachment(bytes, `contact.${ext}`, mime)).id;
}

/** A domain's BIMI logo attachment (read once, re-read after BIMI_RECHECK_MS), or null for none. */
async function domainLogo(domain: string): Promise<string | null> {
  const [known] = await db
    .select()
    .from(_mailAvatarDomains)
    .where(eq(_mailAvatarDomains.domain, domain));
  // A logo is kept alive by the addresses linking it: once none does (each
  // moved to a People photo), the sweep may have taken it — read again.
  const knownLogo =
    known?.attachmentId == null || (await getAttachment(known.attachmentId))
      ? (known?.attachmentId ?? null)
      : undefined;
  if (
    known !== undefined &&
    knownLogo !== undefined &&
    wallNow("expiry") - known.checkedAt.getTime() < BIMI_RECHECK_MS
  )
    return knownLogo;
  const record = parseBimiRecords(
    (await resolveTxtOverHttps(bimiRecordName(domain))).map((chunks) =>
      chunks.join(""),
    ),
  );
  const logoUrl = record.kind === "logo" ? record.url : null;
  const attachmentId =
    logoUrl === null
      ? null
      : known?.logoUrl === logoUrl && knownLogo != null
        ? knownLogo
        : await fetchLogo(domain, logoUrl);
  const set = { attachmentId, logoUrl, checkedAt: new Date() };
  await db
    .insert(_mailAvatarDomains)
    .values({ domain, ...set })
    .onConflictDoUpdate({ target: _mailAvatarDomains.domain, set });
  return attachmentId;
}

/**
 * A BIMI logo stored as an attachment, or null (logged) when it would not
 * load (the domain's server: unreachable, refused, not an SVG, too large)
 * or is no safe SVG Tiny PS. Fetched SSRF-guarded: the URL is the sender's.
 */
async function fetchLogo(domain: string, url: string): Promise<string | null> {
  let res: Response;
  try {
    res = await safeFetch(url, { timeoutMs: 10_000, maxRedirects: 3 });
  } catch (err) {
    if (err instanceof SsrfError || isUnreachableError(err)) {
      console.warn(`[mail-avatars] BIMI logo of ${domain} not loaded: ${err}`);
      return null;
    }
    throw err;
  }
  const mime = res.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
  if (!res.ok || mime !== "image/svg+xml") {
    console.warn(
      `[mail-avatars] BIMI logo of ${domain} not loaded: ${res.status} ${mime}`,
    );
    return null;
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength === 0 || bytes.byteLength > LOGO_BYTES_MAX) {
    console.warn(
      `[mail-avatars] BIMI logo of ${domain} refused: ${bytes.byteLength} bytes`,
    );
    return null;
  }
  if (!isSafeBimiSvg(new TextDecoder().decode(bytes))) {
    console.warn(
      `[mail-avatars] BIMI logo of ${domain} refused: not a safe SVG Tiny PS`,
    );
    return null;
  }
  return (await createAttachment(bytes, `${domain}.svg`, mime)).id;
}

export const mailAvatarsResolveJob = defineJob({
  name: "mail.avatars.resolve",
  description:
    "Finds the picture of each sender Mail has drawn: their photo in the user's Google contacts, else their domain's brand logo (BIMI), so Mail shows it in place of the initials.",
  // Per address: a photo fetch (15 s), a DNS read (10 s), a logo fetch (10 s).
  hold: "seconds",
  input: z.object({}),
  event: z.never(),
  // One pending drain: wants landing while a run works are taken by the next.
  dedup: { key: () => "drain" },
  serial: true,
  maxAttempts: 3,
  run: async () => {
    if (await resolveBatch()) await mailAvatarsResolveJob.enqueue({});
  },
});
