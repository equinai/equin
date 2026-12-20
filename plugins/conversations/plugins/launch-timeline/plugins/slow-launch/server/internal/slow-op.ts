import type { RecordSlowOpInput } from "@plugins/debug/plugins/slow-ops/server";
import type {
  CheckoutSourceKind,
  LaunchCheck,
  LaunchVerdict,
} from "@plugins/conversations/plugins/launch-timeline/core";

export interface LaunchBudgets {
  firstTokenMs: number;
  setupMs: number;
}

const BUDGET: Record<LaunchCheck, keyof LaunchBudgets> = {
  "first-token": "firstTokenMs",
  setup: "setupMs",
};

/**
 * A judged launch as a slow-op item, or null when it is within its budget or
 * was not judged. One op per (check, checkout source): a spare's slow launch
 * and a fresh one's have different causes, so each is its own report.
 */
export function launchSlowOp(
  conversationId: string,
  source: CheckoutSourceKind | null,
  verdict: LaunchVerdict,
  budgets: LaunchBudgets,
): RecordSlowOpInput | null {
  if (verdict.kind === "skipped") return null;
  const thresholdMs = budgets[BUDGET[verdict.check]];
  const ms = verdict.span.awakeMs;
  if (ms < thresholdMs) return null;
  return {
    // Awake time between the record's stamps: the funnel takes the dark
    // wakes inside it off (`attend`), ending at the stretch's end mark.
    timing: { clock: "awake", endedAtMs: verdict.endedAtMs },
    operationKind: "launch",
    operation: `${verdict.check} (${source === null ? "no checkout" : `${source} checkout`})`,
    durationMs: ms,
    ownMs: ms,
    thresholdMs,
    source: "server-slow-op",
    // The spawn job's work: always filed, never held as a restart's
    // evidence (a launch spans minutes; main restarts on every push).
    caller: { kind: "job", label: "conversations.spawn" },
    waits: verdict.split,
    // Which launch: the op's row keeps its slowest launches by id.
    detail: { variant: conversationId },
  };
}
