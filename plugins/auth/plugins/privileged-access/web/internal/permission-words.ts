import { z } from "zod";
import type { PrivilegedGrantRow } from "../../core";

/**
 * What the web still says in its own words about the three permissions that
 * existed before the registry: the card's line, the health row's title and
 * its Grants / Recorded lines, and which ceremony Approve attempts. Every
 * other permission reads its grant's own `title` and `subject` (written by its
 * declaration when it was asked).
 *
 * Compensates for: the web has no view of the permission registry, so these
 * surfaces cannot ask a permission for its words (task-1797876698-ffhu8e
 * makes them registry-driven and deletes this file). Nothing else in web may
 * name a permission.
 */
type Grant = Pick<
  PrivilegedGrantRow,
  "permission" | "scope" | "title" | "subject" | "state" | "writes"
>;

const BoxScope = z.looseObject({
  server: z.string(),
  serverName: z.string().optional(),
  site: z.string().optional(),
  tier: z.number(),
});
const AccountScope = z.looseObject({
  checkout: z.string(),
  providerId: z.string(),
});

type Known =
  | { permission: "main.write" }
  | {
      permission: "box.window";
      place: string;
      site: string | null;
      tier: number;
    }
  | { permission: "account.write"; checkout: string; providerId: string }
  | { permission: "other" };

function known(grant: Grant): Known {
  switch (grant.permission) {
    case "main.write":
      return { permission: "main.write" };
    case "box.window": {
      const scope = BoxScope.parse(grant.scope);
      return {
        permission: "box.window",
        place: scope.site ?? scope.serverName ?? scope.server,
        site: scope.site ?? null,
        tier: scope.tier,
      };
    }
    case "account.write": {
      const scope = AccountScope.parse(grant.scope);
      return { permission: "account.write", ...scope };
    }
    default:
      return { permission: "other" };
  }
}

const writesSoFar = (n: number) => `${n} write${n === 1 ? "" : "s"}`;

/** What the grant asks for, as the card's line says it ("… wants to <this>"). */
export function cardSubject(grant: Grant): string {
  const k = known(grant);
  switch (k.permission) {
    case "main.write":
      return "change main";
    case "box.window":
      return k.site === null
        ? `run commands as root on ${k.place}`
        : k.tier === 3
          ? `run commands as root on ${k.site}'s server`
          : `run commands as the run user of ${k.site} (database writes, restarts)`;
    case "account.write":
      return `let its worktree ${k.checkout} write to your real ${k.providerId} account (every write that copy makes, each logged)`;
    case "other":
      return grant.subject;
  }
}

/** The health row's title: what the grant unlocks, in the fewest words. */
export function rowTitle(grant: Grant): string {
  const k = known(grant);
  switch (k.permission) {
    case "main.write":
      return "Write to main";
    case "box.window":
      return k.tier === 3 ? `Root on ${k.place}` : `Site user on ${k.place}`;
    case "account.write":
    case "other":
      return grant.title;
  }
}

/** What the grant lets the agent do, as the row detail's Grants line. */
export function grantsLine(grant: Grant): string {
  const k = known(grant);
  switch (k.permission) {
    case "main.write":
      return "Writes to main";
    case "box.window":
      return k.tier === 3
        ? `Commands as root on ${k.place} · Tier 3`
        : `Commands as the run user of ${k.place} · Tier 2`;
    case "account.write":
      return `Every write its copy (${k.checkout}) makes to your real ${k.providerId} account`;
    case "other":
      return `To ${grant.subject}`;
  }
}

/** Where what happens under the grant is kept, as the row detail's Recorded line. */
export function recordedLine(grant: Grant): string {
  const k = known(grant);
  switch (k.permission) {
    case "main.write":
    case "account.write":
      return grant.state === "open"
        ? `${writesSoFar(grant.writes)} so far, each in the audit`
        : "Every write, in the audit";
    case "box.window":
      return "Every command, in the box's journal";
    case "other":
      return "Its request and its answer, in the audit";
  }
}

/** What an open grant's card adds after its time left; "" when nothing. */
export function openNote(grant: Grant): string {
  const k = known(grant);
  switch (k.permission) {
    case "main.write":
    case "account.write":
      return ` · ${writesSoFar(grant.writes)}`;
    case "box.window":
      return " · the box records every command in its journal (equin-window)";
    case "other":
      return "";
  }
}

/** Whether main itself lists each write made under the grant (its card draws them, and its closed line counts them). */
export function listsWrites(grant: Grant): boolean {
  return known(grant).permission === "main.write";
}

/**
 * Whether Approve may fall back to a plain click while main has no passkey
 * and this browser cannot make one (the server decides; this only picks the
 * ceremony to attempt).
 */
export function clickWhileNoPasskey(grant: Grant): boolean {
  return known(grant).permission === "main.write";
}
