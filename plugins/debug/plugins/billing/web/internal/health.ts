import {
  ownFailure,
  type HealthStatus,
} from "@plugins/shell/plugins/health-report/web";
import { unreachableStatus } from "@plugins/infra/plugins/health/plugins/internet/core";
import { useBillingItems } from "../components/billing-view";
import {
  conditionKey,
  STATUS_LABEL,
  summarize,
  worstStatus,
  newestDial,
} from "./present";

/**
 * The health report's Billing row: the worst meter's status — attention near
 * a limit or at it, once a live reading is out of date, or while a live
 * meter's read fails — so trouble shows without opening Debug. A live meter not read yet
 * is not trouble (its first read is queued), nor one equin holds no
 * credential for (not set up: a fact about this checkout). Never
 * critical: a meter is something to know about, and the user may acknowledge
 * it (its key names every meter that needs a look, at its level, in its
 * period — so a new month, a worse level or another meter raises it again).
 * The meters failing to load is not acknowledgeable: a breakage, not a
 * condition. When every meter needing a look is a read that never reached
 * its provider, the row is caused by the internet (folded while the machine
 * was offline).
 */
export function useBillingHealth(): HealthStatus {
  const { result, items, now } = useBillingItems();
  if (result.status === "loading") return { state: "unknown" };
  if (result.status === "error")
    return {
      state: "attention",
      causedBy: ownFailure,
      summary: `The meters failed to load: ${result.error.message}`,
    };
  if (items.length === 0) return { state: "absent" };
  const worst = worstStatus(items);
  if (worst === "ok") {
    const fine = items.filter((i) => i.status === "ok").length;
    const pending = items.filter((i) => i.status === "pending").length;
    const notSetUp = items.filter((i) => i.status === "not-set-up").length;
    return {
      state: "ok",
      summary:
        `${fine} meters within their limits` +
        (pending === 0 ? "" : `, ${pending} not read yet`) +
        (notSetUp === 0 ? "" : `, ${notSetUp} not set up`),
    };
  }
  const { attention } = summarize(items, now);
  const names = attention
    .filter((i) => i.status === worst)
    .map((i) => i.row.label);
  const summary = `${STATUS_LABEL[worst]}: ${names.join(", ")}`;
  const acknowledge = attention.map(conditionKey).sort().join(" ");
  const dial = newestDial(attention);
  return dial === null
    ? { state: "attention", summary, acknowledge, causedBy: ownFailure }
    : {
        ...unreachableStatus(dial, { summary, state: "attention" }),
        acknowledge,
      };
}
