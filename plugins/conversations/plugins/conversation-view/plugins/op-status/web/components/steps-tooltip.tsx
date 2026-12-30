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
import type { Step } from "../../core";
import { opStatusTheme } from "../internal/theme";
import { formatSpan } from "../internal/format-span";
import { ToneMark } from "./time-bar";

/** Under a second is not worth a line of its own. */
const ASLEEP_SHOWN_FROM_MS = 1_000;

/** What a tooltip tells of an activity. */
interface ToldSteps {
  steps: readonly Step[];
  /** When it should be over; `null` when not known. */
  estimate: string | null;
  asleepMs: number;
}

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
    return usualMs === null ? null : `~${formatSpan(usualMs)}`;
  return skipped ? "none" : formatSpan(ms ?? 0);
}

const LINE_INK: Record<Step["when"], string> = {
  past: "text-muted-foreground",
  current: "text-muted-foreground",
  upcoming: "text-faint-foreground",
};

function StepLine({ step }: { step: Step }) {
  const { label, tone, when, usualMs, detail } = step;
  const current = when === "current";
  const late = tone === "slow" ? cn("op-late") : undefined;
  const usually =
    current && usualMs !== null ? `usually ${formatSpan(usualMs)}` : null;
  return (
    <Stack as="span" direction="row" gap="sm" className="op-tip-step">
      <ToneMark tone={tone} />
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
 * Where an activity is and whether it is slow: its steps, a line each, the
 * current one saying more, then when it should be over (prototype
 * proto-1797980465-x6ld9u, direction `steps`). It wears the panel's sub-theme, which popups leave, so
 * its inks are the rows'.
 */
export function StepsCard({ steps, estimate, asleepMs }: ToldSteps) {
  return (
    <Theme name={subThemeScope(opStatusTheme)} surface="none">
      <Stack gap="xs" className="op-tip">
        {steps.map((step) => (
          <StepLine key={step.id} step={step} />
        ))}
        {estimate !== null && (
          <>
            <Separator />
            <Text variant="caption" as="div" className="text-muted-foreground">
              {estimate}
            </Text>
          </>
        )}
        {asleepMs >= ASLEEP_SHOWN_FROM_MS && (
          <>
            <Separator />
            <Text variant="caption" as="div" className="text-muted-foreground">
              <Ends
                start="Machine asleep, not counted"
                end={formatSpan(asleepMs)}
              />
            </Text>
          </>
        )}
      </Stack>
    </Theme>
  );
}

/** Puts an activity's steps on a part of what draws it, above it. */
export function WithStepsTooltip({
  onRowFocus = false,
  children,
  ...told
}: ToldSteps & {
  /** Also shown while the row (or the head) has the keyboard focus. */
  onRowFocus?: boolean;
  children: ReactElement;
}) {
  const { root, trigger } = useControlFocusOpen({ enabled: onRowFocus });
  return (
    <Tooltip {...root}>
      <TooltipTrigger render={children} {...trigger} />
      <TooltipCardContent side="top" align="center">
        <StepsCard {...told} />
      </TooltipCardContent>
    </Tooltip>
  );
}
