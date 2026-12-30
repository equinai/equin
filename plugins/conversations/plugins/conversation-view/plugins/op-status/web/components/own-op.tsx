import { CollapsibleChevron } from "@plugins/primitives/plugins/collapsible/web";
import { rigidClass } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import type { ActivityState } from "../../core";
import type { OwnOp } from "../internal/activity";
import { formatSpan } from "../internal/format-span";
import { StateIcon, WaitedIcon } from "./state-icon";
import { WithStepsTooltip } from "./steps-tooltip";
import { TimeBar } from "./time-bar";

/**
 * The panel's head: where the conversation's own op stands and since when, how
 * many activities run and wait on the machine, and — folded — its step, the
 * wait it had and its bar, its usual next steps ahead of it. Open, the op is a row of the list like the
 * others, so the head keeps to its line.
 */
export function OwnOpHead({
  own,
  counts,
  open,
  controls,
}: {
  own: OwnOp;
  counts: Record<ActivityState, number>;
  open: boolean;
  /** Leave room before the chevron for the list's options trigger. */
  controls: boolean;
}) {
  return (
    <span className="op-own">
      <span className="op-own-line" data-controls={controls ? "" : undefined}>
        <Text
          variant="label"
          className={cn("font-semibold text-strong-foreground", rigidClass())}
        >
          {own.headline}
        </Text>
        {!open && own.step !== null && (
          <Text
            variant="caption"
            className={cn("tabular-nums text-muted-foreground", rigidClass())}
          >
            {own.step}
          </Text>
        )}
        <StateIcon state={own.state} slow={own.slow} />
        <Text
          variant="caption"
          className={cn(
            "op-own-time tabular-nums",
            own.slow ? "op-late" : "text-muted-foreground",
          )}
        >
          {formatSpan(own.elapsed)}
          {!open && own.waited !== null && (
            <span className="op-waited text-faint-foreground">
              <WaitedIcon />
              {formatSpan(own.waited)}
            </span>
          )}
        </Text>
        <Text variant="caption" className="op-own-counts text-muted-foreground">
          {counts.running > 0 && <span>{counts.running} running</span>}
          {counts.waiting > 0 && <span>{counts.waiting} waiting</span>}
        </Text>
        <CollapsibleChevron
          open={open}
          className="size-3.5 text-faint-foreground"
        />
      </span>
      {!open && (
        <WithStepsTooltip
          steps={own.steps}
          estimate={own.estimate}
          asleepMs={own.asleep}
          onRowFocus
        >
          <TimeBar pieces={own.bar} share={1} />
        </WithStepsTooltip>
      )}
    </span>
  );
}
