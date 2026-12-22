import {
  WAIT_KINDS,
  linePositionText,
  liveTimes,
  type LinePosition,
  type OpLiveTimes,
} from "@plugins/debug/plugins/profiling/plugins/op-log/core";
import {
  opRowToFoldState,
  type OpRow,
} from "@plugins/debug/plugins/profiling/plugins/op-log/plugins/op-store/core";
import type { SleepNow } from "@plugins/infra/plugins/host/plugins/machine-sleep/core";
import { OP_KINDS, type OpKind } from "@plugins/infra/plugins/worktree/core";
import { formatElapsed } from "@plugins/primitives/plugins/relative-time/web";
import { slugOf } from "./conversation-op-slug";

// What the panel and the sidebar chip share: which op a conversation shows, an
// op's clocks, and the chip's one state line. The panel's own words, groups
// and order are `activity.ts`.

/**
 * The worktree an op ran in. `opSlug`, or — for a legacy line that carried none
 * — the last segment of its branch (`claude-web/att-x` → `att-x`), which is the
 * same id by the basename invariant.
 */
export function opSlugOf(row: OpRow): string {
  return row.opSlug ?? slugOf(row.branch);
}

// Which op a worktree shows when it somehow has several in flight: a push
// (global-lock-contended, highest stakes) outranks a check, which outranks a
// build; a test, an e2e run or a script contends for the host grant only and
// yields the display slot. `Record<OpKind, …>` keeps it complete: a kind without a rank is
// a type error.
const OP_RANK: Record<OpKind, number> = {
  push: 4,
  check: 3,
  build: 2,
  test: 1,
  e2e: 1,
  script: 1,
  project: 1,
  upgrade: 1,
};

/** The worktree's in-flight ops, the one it shows first (by `OP_RANK`, then oldest). */
export function opsOfSlug(rows: readonly OpRow[], slug: string): OpRow[] {
  return rows
    .filter((r) => opSlugOf(r) === slug)
    .sort(
      (a, b) =>
        OP_RANK[b.kind] - OP_RANK[a.kind] ||
        a.requestedAt.getTime() - b.requestedAt.getTime(),
    );
}

/**
 * Waited vs worked vs asleep at `now`, off the reducer's one derivation.
 * `sleepNow` is the machine's sleep clock (`useSleepNowForFold`; `null` =
 * unknown): with it, a nap since the op's last event is asleep, never worked.
 */
export function timesOf(
  row: OpRow,
  now: number,
  sleepNow: SleepNow,
): OpLiveTimes {
  return liveTimes(opRowToFoldState(row), now, sleepNow);
}

/**
 * How an op names itself, and what it is doing while it works. An
 * OPPORTUNISTIC op (it runs only because the host is idle — the idle test
 * batch) says so, and that it gives way: `Idle test run — yields to work`,
 * never `Test — Testing`, which would read as someone's work in progress.
 */
export function opWording(row: OpRow): { label: string; progressive: string } {
  const { label, progressive } = OP_KINDS[row.kind];
  return row.opportunistic
    ? {
        label: `Idle ${label.toLowerCase()} run`,
        progressive: "yields to work",
      }
    : { label, progressive };
}

/**
 * The one state line: `Build — waiting for a host CPU grant · 3rd in line ·
 * 12:03` while parked in a wait (`position`: the op's place in that wait's
 * line, `linePosition` over every in-flight op — `null` while the ops are not
 * known yet; the clock is the wait's own, a nap inside it
 * excluded), `Build — Building` while working.
 */
export function stateLine(
  row: OpRow,
  position: LinePosition | null,
  now: number,
  sleepNow: SleepNow,
): string {
  const { label, progressive } = opWording(row);
  const wait = row.openWait;
  if (!wait) return `${label} — ${progressive}`;
  const requeue = wait.cycle > 0 ? ` · requeue #${wait.cycle}` : "";
  const clock = formatElapsed(timesOf(row, now, sleepNow).openWaitMs);
  return `${label} — ${WAIT_KINDS[wait.kind].sentence(wait.reason)}${requeue}${linePositionText(position)} · ${clock}`;
}
