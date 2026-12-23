import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { formatElapsed } from "@plugins/primitives/plugins/relative-time/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { rigidClass } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import type { Step } from "../../core";
import type { OwnOp } from "../internal/activity";
import { SegmentBar } from "./segments";

/** The step's time: what it took, or what it usually takes when not reached. */
function timeOf(step: Step): string | null {
  if (step.ms !== null) return formatElapsed(step.ms);
  return step.when !== "upcoming" || step.usualMs === null
    ? null
    : `~${formatElapsed(step.usualMs)}`;
}

const NAME_TONE: Record<Step["when"], string> = {
  past: "text-muted-foreground",
  current: "font-medium text-foreground",
  upcoming: "text-faint-foreground",
};

/** The own op's phases, each under its segment — what the panel shows folded. */
function Steps({ steps }: { steps: readonly Step[] }) {
  return (
    <span className="op-steps">
      {steps.map((step) => {
        const time = timeOf(step);
        return (
          <span key={step.id} className="op-step">
            <SegmentBar segment={step.segment} />
            <Text
              variant="caption"
              className={cn("op-step-label", NAME_TONE[step.when])}
            >
              <span>{step.label}</span>
              {time !== null && (
                <span
                  className={cn(
                    "tabular-nums",
                    step.when !== "current" && "text-faint-foreground",
                  )}
                >
                  {time}
                </span>
              )}
            </Text>
          </span>
        );
      })}
    </span>
  );
}

/**
 * The panel's head: where the conversation's own op stands and what to expect.
 * Folded, its phases under that and how many other activities there are; open,
 * the op is a row of the list like the others, so the head keeps to its line.
 */
export function OwnOpHead({
  own,
  others,
  open,
}: {
  own: OwnOp;
  others: number;
  open: boolean;
}) {
  return (
    <span className="op-own">
      <Stack direction="row" gap="sm" align="baseline" as="span">
        <Text variant="body" className={cn("font-semibold", rigidClass())}>
          {own.headline}
        </Text>
        <Fill as="span" className="truncate">
          <Text variant="label" tone="muted" className="font-normal">
            {own.detail}
          </Text>
        </Fill>
        {!open && others > 0 && (
          <Text
            variant="label"
            tone="muted"
            className={cn("font-normal", rigidClass())}
          >
            {others} other{others === 1 ? "" : "s"}
          </Text>
        )}
      </Stack>
      {!open && <Steps steps={own.steps} />}
    </span>
  );
}
