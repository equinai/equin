import type { BoxOsFacts, BoxOsScope } from "./facts";
import { BOX_REBOOT_WINDOW_PERIOD_MS } from "./reboot-window";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * How long each condition may stand before it needs a look. Each grace is
 * longer than the box's own cycle that should clear it: unattended-upgrades
 * and the apt lists run daily, so a security update or a stale list older
 * than two days means the cycle stopped; Caddy's repository is not a security
 * origin, so a week. A pending reboot is judged against the reboot window the
 * box reports (`rebootVerdict`); these two ages apply only to a box with no
 * scheduled window.
 */
export const BOX_OS_THRESHOLDS = Object.freeze({
  rebootAttentionMs: BOX_REBOOT_WINDOW_PERIOD_MS + DAY_MS,
  rebootCriticalMs: 30 * DAY_MS,
  /**
   * How long after the window fired a box may still be up before it counts
   * as not rebooted: the reboot waits out apt's own runs and the deploy lock
   * (a converge or ship in flight) first.
   */
  rebootWindowRunMs: 2 * HOUR_MS,
  securityAttentionMs: 2 * DAY_MS,
  listsStaleMs: 2 * DAY_MS,
  caddyAttentionMs: 7 * DAY_MS,
  /** Standard support ending within this window needs a plan (attention, shown — not reported). */
  supportEndingMs: 180 * DAY_MS,
  /** …and within this one it is urgent (critical, reported). */
  supportUrgentMs: 30 * DAY_MS,
  /** A probe older than this is dated in the row's summary (the job runs every six hours). */
  readStaleMs: 26 * HOUR_MS,
  /** No probe answered for this long: the server is no longer watched, which needs a look. */
  unansweredMs: DAY_MS,
});

/**
 * When what the box itself does not date was first seen (local ms), kept
 * across probes: each waiting security update by package (so a stream of
 * new updates, each installed within a day, never reads as one update
 * waiting for days), and Caddy being behind.
 */
export interface BoxOsSince {
  securitySeen: Readonly<Record<string, number>>;
  caddySince: number | null;
}

/** When the oldest security update still waiting was first seen, or null when none is. */
export function oldestSecuritySeen(
  facts: BoxOsFacts,
  since: BoxOsSince,
): number | null {
  if (facts.updates.kind !== "read") return null;
  const seen = facts.updates.security
    .map((p) => since.securitySeen[p])
    .filter((t) => t !== undefined);
  return seen.length > 0 ? Math.min(...seen) : null;
}

export const BOX_OS_PROBLEM_KINDS = [
  "reboot-pending",
  "security-updates",
  "lists-stale",
  "caddy-behind",
  "support-ending",
  "updates-unreadable",
] as const;
export type BoxOsProblemKind = (typeof BOX_OS_PROBLEM_KINDS)[number];

/**
 * How much a condition matters now:
 * - `ok`: in its grace — the box's own cycle clears it (unattended-upgrades
 *   installs a security update within a day, the weekly reboot window applies
 *   a pending reboot). Said in the row's summary, but the row stays green: a
 *   box gets a security update most days, so anything louder would keep the
 *   health dot off green for good.
 * - `info`: the box is clearing it right now (the reboot window started).
 * - `attention` / `critical`: the cycle did not clear it.
 */
export type BoxOsLevel = "ok" | "info" | "attention" | "critical";

/** One thing the box is behind on, with how much it matters now. */
export interface BoxOsProblem {
  kind: BoxOsProblemKind;
  level: BoxOsLevel;
  /** One clause, sentence case ("Reboot pending for 122 days"). */
  text: string;
}

const LEVEL_RANK: Record<BoxOsLevel, number> = {
  ok: 0,
  info: 1,
  attention: 2,
  critical: 3,
};

/** "1 day" / "122 days" / "5 hours" — whole units, no locale. */
export function spanWords(ms: number): string {
  if (ms < DAY_MS) {
    const h = Math.max(1, Math.floor(ms / HOUR_MS));
    return `${h} hour${h === 1 ? "" : "s"}`;
  }
  const d = Math.floor(ms / DAY_MS);
  return `${d} day${d === 1 ? "" : "s"}`;
}

const count = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

/** What asked for the reboot, in a few words: kernels counted, the rest named. */
function rebootCause(reboot: NonNullable<BoxOsFacts["reboot"]>): string {
  const kernels = reboot.packages.filter((p) => p.startsWith("linux-image-"));
  const rest = reboot.packages.filter(
    (p) => !p.startsWith("linux-image-") && p !== "linux-base",
  );
  const parts = [
    kernels.length > 0 ? count(kernels.length, "kernel update") : null,
    ...rest.slice(0, 3),
  ].filter((p) => p !== null);
  return parts.length > 0 ? ` (${parts.join(", ")})` : "";
}

/** `2026-12-13 03:00 UTC`: a box-clock instant, the same on every computer. */
function utcMinute(ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/**
 * A pending reboot, judged against the reboot window the box reports — the
 * one thing that applies it (unattended-upgrades never reboots):
 * - the window's reboot service started after the reboot was asked for and
 *   the box has not booted since: waiting on apt or a deploy for up to
 *   `rebootWindowRunMs` (info), then the window is broken — critical,
 *   whatever the age;
 * - the window is scheduled and has not had its turn yet: it will reboot the
 *   box then — ok, the date said, however old the request (a box converged
 *   long after its updates waits for its first window, not a report);
 * - no scheduled window (absent, stopped, or not read by an older probe):
 *   nothing will reboot the box — the age thresholds decide, and the text
 *   says why nothing will (on a server that hosts no site, no deploy ever
 *   installs one: its owner reboots it).
 */
function rebootVerdict(
  facts: BoxOsFacts,
  reboot: NonNullable<BoxOsFacts["reboot"]>,
  scope: BoxOsScope,
): BoxOsProblem {
  const t = BOX_OS_THRESHOLDS;
  const asked = reboot.since ?? reboot.lastAskedAt;
  const age = Math.max(0, facts.readAt - asked);
  const head = `Reboot pending ${reboot.since === null ? "at least " : ""}for ${spanWords(age)}${rebootCause(reboot)}`;
  const w = facts.rebootWindow;
  if (
    w.kind === "installed" &&
    w.lastRanAt !== null &&
    w.lastRanAt >= asked &&
    facts.bootedAt < w.lastRanAt
  ) {
    return facts.readAt - w.lastRanAt >= t.rebootWindowRunMs
      ? {
          kind: "reboot-pending",
          level: "critical",
          text: `${head}: the reboot window started ${utcMinute(w.lastRanAt)} and the box did not reboot`,
        }
      : {
          kind: "reboot-pending",
          level: "info",
          text: `${head}: the reboot window started ${utcMinute(w.lastRanAt)}, rebooting once apt or a deploy in flight finishes`,
        };
  }
  if (w.kind === "installed" && w.scheduled && w.nextAt !== null) {
    return {
      kind: "reboot-pending",
      level: "ok",
      text: `${head}: the reboot window applies it ${utcMinute(w.nextAt)}`,
    };
  }
  const why =
    w.kind === "absent"
      ? scope === "hosts-site"
        ? ": no reboot window on the box (a deploy installs it)"
        : ": nothing of equin's reboots a server that hosts no site"
      : w.kind === "installed"
        ? ": the reboot window's timer is not running"
        : "";
  return {
    kind: "reboot-pending",
    level:
      age >= t.rebootCriticalMs
        ? "critical"
        : age >= t.rebootAttentionMs
          ? "attention"
          : "ok",
    text: `${head}${why}`,
  };
}

/**
 * Every condition the box is behind on, worst first. Pure: `now` is this
 * computer's clock, `since` the first-seen times the store kept, `scope`
 * what equin installed on the box ({@link BoxOsScope}).
 */
export function boxOsProblems(
  facts: BoxOsFacts,
  since: BoxOsSince,
  now: number,
  scope: BoxOsScope,
): BoxOsProblem[] {
  const t = BOX_OS_THRESHOLDS;
  const problems: BoxOsProblem[] = [];
  // The box's clock dates what the box dates; the span is measured on it too.
  const boxNow = facts.readAt;

  if (facts.reboot !== null)
    problems.push(rebootVerdict(facts, facts.reboot, scope));

  if (facts.updates.kind === "unreadable") {
    problems.push({
      kind: "updates-unreadable",
      level: "attention",
      text: `Waiting updates could not be read: ${facts.updates.detail}`,
    });
  } else if (facts.updates.securityCount > 0) {
    const oldest = oldestSecuritySeen(facts, since);
    const age = oldest === null ? 0 : Math.max(0, now - oldest);
    problems.push({
      kind: "security-updates",
      level: age >= t.securityAttentionMs ? "attention" : "ok",
      text: `${count(facts.updates.securityCount, "security update")} waiting${age >= HOUR_MS ? ` for ${spanWords(age)}` : ""}`,
    });
  }

  if (facts.listsUpdatedAt === null) {
    problems.push({
      kind: "lists-stale",
      level: "attention",
      text: "apt has no record of refreshing its package lists",
    });
  } else if (boxNow - facts.listsUpdatedAt >= t.listsStaleMs) {
    problems.push({
      kind: "lists-stale",
      level: "attention",
      text: `apt last refreshed its package lists ${spanWords(boxNow - facts.listsUpdatedAt)} ago`,
    });
  }

  // Caddy is converge's (its repository, its update origin) only on a box a
  // site deploys to; one found elsewhere is its owner's to keep.
  if (
    scope === "hosts-site" &&
    facts.caddy.kind === "installed" &&
    facts.caddy.installed !== facts.caddy.candidate
  ) {
    const age =
      since.caddySince === null ? 0 : Math.max(0, now - since.caddySince);
    problems.push({
      kind: "caddy-behind",
      level: age >= t.caddyAttentionMs ? "attention" : "ok",
      text: `Caddy ${facts.caddy.installed}, ${facts.caddy.candidate} available`,
    });
  }

  if (facts.support.kind === "known") {
    const ends = Date.parse(`${facts.support.endsOn}T00:00:00Z`);
    const left = ends - boxNow;
    if (left <= 0) {
      problems.push({
        kind: "support-ending",
        level: "critical",
        text: `${facts.os.prettyName} left standard support on ${facts.support.endsOn}`,
      });
    } else if (left <= t.supportEndingMs) {
      problems.push({
        kind: "support-ending",
        level: left <= t.supportUrgentMs ? "critical" : "attention",
        text: `${facts.os.prettyName} leaves standard support in ${spanWords(left)} (${facts.support.endsOn})`,
      });
    }
  }

  return problems.sort((a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level]);
}

/**
 * The first-seen times to store with a probe: a condition still standing
 * keeps the time it was first seen, one that cleared drops it, a new one
 * starts now.
 */
export function nextSince(
  facts: BoxOsFacts,
  prev: BoxOsSince | null,
  now: number,
): BoxOsSince {
  const caddy =
    facts.caddy.kind === "installed" &&
    facts.caddy.installed !== facts.caddy.candidate;
  // A list that could not be read says nothing about whether they cleared.
  const securitySeen =
    facts.updates.kind === "unreadable"
      ? (prev?.securitySeen ?? {})
      : Object.fromEntries(
          facts.updates.security.map((p) => [p, prev?.securitySeen[p] ?? now]),
        );
  return {
    securitySeen,
    caddySince: caddy ? (prev?.caddySince ?? now) : null,
  };
}

/** The worst level among `problems`, or `ok` when none. */
export function worstLevel(problems: readonly BoxOsProblem[]): BoxOsLevel {
  return problems[0]?.level ?? "ok";
}
