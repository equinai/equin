import type { ReactElement } from "react";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { rigidClass } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Theme } from "@plugins/primitives/plugins/css/plugins/theme-boundary/web";
import {
  subThemeScope,
  type ClassName,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/core";
import {
  cn,
  Separator,
  Tooltip,
  TooltipCardContent,
  TooltipTrigger,
  useControlFocusOpen,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { formatElapsed } from "@plugins/primitives/plugins/relative-time/web";
import type { Step } from "../../core";
import { opStatusTheme } from "../internal/theme";
import { SegmentBar } from "./segments";

/** Under a second is not worth a line of its own. */
const ASLEEP_SHOWN_FROM_MS = 1_000;

/** A name and its time, at the two ends of a line. */
function Ends({
  start,
  end,
  endClassName,
}: {
  start: string;
  end: string | null;
  endClassName?: ClassName;
}) {
  return (
    <Stack as="span" direction="row" gap="lg" align="baseline">
      <Fill as="span">{start}</Fill>
      {end !== null && (
        <span className={cn(rigidClass(), "tabular-nums", endClassName)}>
          {end}
        </span>
      )}
    </Stack>
  );
}

/** What it took; `~` what it usually takes, for one not reached. */
function timeOf({ when, ms, skipped, usualMs }: Step): string | null {
  if (when === "upcoming")
    return usualMs === null ? null : `~${formatElapsed(usualMs)}`;
  return skipped ? "none" : formatElapsed(ms ?? 0);
}

const LINE_INK: Record<Step["when"], string> = {
  past: "text-muted-foreground",
  current: "text-muted-foreground",
  upcoming: "text-faint-foreground",
};

function StepLine({ step }: { step: Step }) {
  const { label, segment, when, usualMs, detail } = step;
  const current = when === "current";
  const late = segment.tone === "slow" ? cn("op-late") : undefined;
  const usually =
    current && usualMs !== null ? `usually ${formatElapsed(usualMs)}` : null;
  return (
    <Stack as="span" direction="row" gap="sm" className="op-tip-step">
      {/* Where it is, not how far: the count is in words beside it. */}
      <SegmentBar segment={{ ...segment, share: null }} />
      <Fill as="span">
        <Text variant="caption" as="div" className={LINE_INK[when]}>
          <span
            className={cn("block", current && "font-semibold text-foreground")}
          >
            <Ends start={label} end={timeOf(step)} endClassName={late} />
          </span>
          {detail !== null ? (
            <Ends start={detail} end={usually} endClassName={late} />
          ) : (
            usually !== null && (
              <span className={cn("block tabular-nums", late)}>{usually}</span>
            )
          )}
        </Text>
      </Fill>
    </Stack>
  );
}

/**
 * Where an activity is and whether it is slow: its segments stood upright, a
 * line each, the current one saying more (prototype proto-1797980465-x6ld9u,
 * direction `steps`). It wears the panel's sub-theme, which popups leave, so
 * its inks are the rows'.
 */
export function StepsCard({
  steps,
  asleepMs,
}: {
  steps: readonly Step[];
  asleepMs: number;
}) {
  return (
    <Theme name={subThemeScope(opStatusTheme)} surface="none">
      <Stack gap="xs" className="op-tip">
        {steps.map((step) => (
          <StepLine key={step.id} step={step} />
        ))}
        {asleepMs >= ASLEEP_SHOWN_FROM_MS && (
          <>
            <Separator />
            <Text variant="caption" as="div" className="text-muted-foreground">
              <Ends
                start="Machine asleep, not counted"
                end={formatElapsed(asleepMs)}
              />
            </Text>
          </>
        )}
      </Stack>
    </Theme>
  );
}

/** Puts a row's steps on one of its cells, above it. */
export function WithStepsTooltip({
  steps,
  asleepMs,
  onRowFocus = false,
  children,
}: {
  steps: readonly Step[];
  asleepMs: number;
  /** Also shown while the row has the keyboard focus. */
  onRowFocus?: boolean;
  children: ReactElement;
}) {
  const { root, trigger } = useControlFocusOpen({ enabled: onRowFocus });
  return (
    <Tooltip {...root}>
      <TooltipTrigger render={children} {...trigger} />
      <TooltipCardContent side="top" align="center">
        <StepsCard steps={steps} asleepMs={asleepMs} />
      </TooltipCardContent>
    </Tooltip>
  );
}
