import { z } from "zod";
import {
  getTokenFromCentral,
  reportServiceAnswered,
  reportServiceDisabled,
} from "@plugins/auth/server";
import { googleApisService } from "@plugins/auth/plugins/google/server";
import { GoogleServiceDisabledError } from "@plugins/integrations/plugins/google-api/core";
import { defineJob } from "@plugins/infra/plugins/jobs/server";
import { contactPhotosPermission } from "../../core";
import {
  PEOPLE_SERVICE,
  PeopleUnauthorizedError,
  readContactsIndex,
  type ContactsIndex,
  type FetchPage,
} from "./people";
import {
  mailAvatarsResolveJob,
  recordSync,
  replaceContactsDirectory,
  replaceContactsIndex,
} from "./resolve";

/** No People index here, and why: no consent for the scopes, or a checkout central hands no contacts token. */
type NoToken = "needs-consent" | "checkout-refused";
/** No People index, and why: no token, or the People API turned off in the OAuth client's project. */
type NoIndex = NoToken | "api-disabled";

/** Each People page, sent through the Google APIs service client. */
const peopleFetch: FetchPage = (url, init) =>
  googleApisService.fetch(new Request(url, init));

/** What found the People API off, as the Accounts row names it. */
const WHAT = "Mail's contact photos (sender pictures)";

/**
 * A contacts-scoped Google token, or why there is none as a normal state;
 * any other failure throws.
 */
async function contactsToken(
  refused?: string,
): Promise<{ kind: "token"; token: string } | { kind: NoToken }> {
  const res = await getTokenFromCentral({
    permission: contactPhotosPermission,
    refused,
  });
  if (res.ok) return { kind: "token", token: res.accessToken };
  if (res.needsConsent) return { kind: "needs-consent" };
  // An agent worktree, which central hands no token its checkout access
  // does not name (auth CLAUDE.md, "Checkout access"): BIMI still runs.
  if (res.code === "checkout-refused") return { kind: "checkout-refused" };
  throw new Error(`Google contacts token: ${res.message}`);
}

/** The People index, asking for a fresh token once when the API refuses one. */
async function readIndexOnce(token: string): Promise<ContactsIndex | NoToken> {
  try {
    return await readContactsIndex(token, peopleFetch);
  } catch (err) {
    if (!(err instanceof PeopleUnauthorizedError)) throw err;
    const fresh = await contactsToken(err.token);
    if (fresh.kind !== "token") return fresh.kind;
    return await readContactsIndex(fresh.token, peopleFetch);
  }
}

/**
 * The People index, or why there is none. The API turned off in the OAuth
 * client's project is a setup only the user does: told to central (the
 * Accounts health row shows it with its console link) and returned as a
 * state, never thrown — retrying it would fail the same way.
 */
async function readIndex(token: string): Promise<ContactsIndex | NoIndex> {
  let index: ContactsIndex | NoToken;
  try {
    index = await readIndexOnce(token);
  } catch (err) {
    if (!(err instanceof GoogleServiceDisabledError)) throw err;
    await reportServiceDisabled("google", { ...err.disabled, what: WHAT });
    return "api-disabled";
  }
  return index;
}

/**
 * One contacts sync: the People index replaced (no token — no consent for
 * the contacts scopes, or a worktree central refuses — or the People API
 * turned off in the project: recorded so, the index left as it was, a normal
 * state; the BIMI half still runs), then the wanted addresses resolved.
 */
async function syncContacts(): Promise<void> {
  const token = await contactsToken();
  const index =
    token.kind === "token" ? await readIndex(token.token) : token.kind;
  if (typeof index === "string") {
    await recordSync(index);
  } else {
    await replaceContactsIndex(index.photos);
    await replaceContactsDirectory(index.directory);
    await recordSync("synced");
    // People answered: clear a record of it off — after the index is
    // stored, so a central that cannot be told costs no sync.
    await reportServiceAnswered("google", PEOPLE_SERVICE);
  }
  await mailAvatarsResolveJob.enqueue({});
}

export const mailAvatarsSyncContactsJob = defineJob({
  name: "mail.avatars.sync-contacts",
  description:
    "Reads the user's Google contacts and other contacts: which have a photo, so Mail draws the people they know by their picture, and every address with its name, so compose suggests them as recipients.",
  // A few People API pages, 30 s bound each.
  hold: "seconds",
  input: z.object({}),
  event: z.never(),
  dedup: "singleton",
  // Daily on main (contacts have no change signal Mail can hear); a worktree
  // syncs when its Mail first wants a picture. Also on a Google grant and on
  // the user's Check again for the People API (machine/index.ts).
  schedule: { cron: "23 4 * * *" },
  run: syncContacts,
});
