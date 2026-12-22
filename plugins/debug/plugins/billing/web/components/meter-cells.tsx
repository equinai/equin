import type { ReactElement } from "react";
import {
  formatMoney,
  type MeterState,
} from "@plugins/integrations/plugins/billing/core";
import type { DateFormatter } from "@plugins/fields/plugins/date/plugins/format/core";
import { Meter } from "@plugins/primitives/plugins/css/plugins/meter/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { StatusDot } from "@plugins/primitives/plugins/css/plugins/status-dot/web";
import { WithTooltip } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { formatRelativeTime } from "@plugins/primitives/plugins/relative-time/web";
import type { StatusTone } from "@plugins/primitives/plugins/css/plugins/badge/core";
import {
  FAILURE_LABEL,
  formatDay,
  meterTone,
  num,
  readingText,
  SOURCE_HINT,
  SOURCE_LABEL,
  type BillingItem,
} from "../internal/present";

/**
 * A meter's reading on its row: the number that matters and, where the
 * reading has an edge, the bar filling towards it.
 */
export function MeterCell({ item }: { item: BillingItem }): ReactElement {
  if (item.state.kind === "never-entered")
    return (
      <Text variant="caption" tone="muted">
        Not entered yet
      </Text>
    );
  if (item.state.kind === "not-held")
    return (
      <Text variant="caption" tone="faint">
        {item.row.meter.source === "live"
          ? "You don't use this"
          : "You don't have this"}
      </Text>
    );
  if (item.state.kind === "not-set-up")
    return (
      <Text variant="caption" tone="faint">
        Not set up
      </Text>
    );
  if (item.state.kind === "not-read-yet")
    return (
      <Text variant="caption" tone="faint">
        Not read yet
      </Text>
    );
  if (item.state.kind === "read-failed") {
    const { reason, detail, last } = item.state;
    // Never a zero: the reason, and the last reading marked as old.
    return (
      <Stack gap="2xs">
        <Text variant="caption" tone="destructive">
          {FAILURE_LABEL[reason]}: {detail}
        </Text>
        {last !== null && (
          <Text variant="caption" tone="muted">
            {readingText(last.reading)} · last read{" "}
            {formatRelativeTime(new Date(last.at))}
          </Text>
        )}
      </Stack>
    );
  }
  const r = item.state.reading;
  const tone = meterTone(item.status);
  switch (r.kind) {
    case "quota": {
      if (r.limit === 0)
        return (
          <Text variant="count">
            {num(r.used)} <Text tone="muted">{r.unit} · switched off</Text>
          </Text>
        );
      const share = r.used / r.limit;
      return (
        <Stack gap="2xs">
          <Stack direction="row" gap="sm" justify="between">
            <Text variant="count">
              {num(r.used)}{" "}
              <Text tone="muted">
                / {num(r.limit)} {r.unit}
              </Text>
            </Text>
            <Text variant="count" tone="muted">
              {Math.round(share * 100)}%
            </Text>
          </Stack>
          <Meter
            value={share}
            tone={tone}
            label={`${num(r.used)} of ${num(r.limit)} ${r.unit}`}
          />
        </Stack>
      );
    }
    case "plan":
      return (
        <Stack gap="2xs">
          <Text variant="count">
            {formatMoney(r.price)} <Text tone="muted">/ {r.per}</Text>
          </Text>
          {r.extra !== null && (
            <Meter
              value={r.extra.used / r.extra.limit}
              tone={tone}
              label={`${num(r.extra.used)} of ${num(r.extra.limit)} ${r.extra.unit}`}
            />
          )}
        </Stack>
      );
    case "balance":
      // A balance with no total (topped up at will) has no edge: no bar.
      if (r.total === null)
        return (
          <Text variant="count">
            {formatMoney(r.left)} <Text tone="muted">left</Text>
          </Text>
        );
      return (
        <Stack gap="2xs">
          <Stack direction="row" gap="sm" justify="between">
            <Text variant="count">
              {formatMoney(r.left)} <Text tone="muted">left</Text>
            </Text>
            <Text variant="count" tone="muted">
              of {formatMoney(r.total)}
            </Text>
          </Stack>
          <Meter
            value={r.total.micros > 0 ? r.left.micros / r.total.micros : 0}
            tone={item.status === "ok" ? "success" : tone}
            label={`${formatMoney(r.left)} left of ${formatMoney(r.total)}`}
          />
        </Stack>
      );
    case "spend":
      return (
        <Stack gap="2xs">
          <Stack direction="row" gap="sm" justify="between">
            <Text variant="count">{formatMoney(r.amount)}</Text>
            {r.budget !== null && (
              <Text variant="count" tone="muted">
                of {formatMoney(r.budget)}
              </Text>
            )}
          </Stack>
          {r.budget !== null && r.budget.micros > 0 && (
            <Meter
              value={r.amount.micros / r.budget.micros}
              tone={tone}
              label={`${formatMoney(r.amount)} of ${formatMoney(r.budget)}`}
            />
          )}
        </Stack>
      );
    default:
      return r satisfies never;
  }
}

/** When the reading next changes by itself (resets, renews, expires). */
export function WhenCell({
  item,
  now,
  dates,
}: {
  item: BillingItem;
  now: Date;
  dates: DateFormatter;
}): ReactElement | null {
  if (item.state.kind !== "reading") return null;
  const r = item.state.reading;
  if (r.kind === "spend")
    return (
      <Text variant="caption" tone="muted">
        This period so far
      </Text>
    );
  const at =
    r.kind === "quota"
      ? r.resetsAt
      : r.kind === "plan"
        ? r.renewsAt
        : r.expiresAt;
  const verb =
    r.kind === "quota" ? "Resets" : r.kind === "plan" ? "Renews" : "Expires";
  if (at === null)
    return (
      <Text variant="caption" tone="muted">
        {r.kind === "balance"
          ? "No expiry"
          : r.kind === "quota"
            ? "Never resets"
            : "No renewal date"}
      </Text>
    );
  return (
    <Text variant="caption" tone="muted">
      {verb} <Text tone="strong">{formatDay(dates, at, now)}</Text>
    </Text>
  );
}

/**
 * A live meter's dot: live once read, attention while its read fails, faint
 * before the first, while not set up or marked unused.
 */
function liveTone(state: MeterState): StatusTone {
  return state.kind === "read-failed"
    ? "attention"
    : state.kind === "not-read-yet" ||
        state.kind === "not-set-up" ||
        state.kind === "not-held"
      ? "faint"
      : "live";
}

/** When a live meter was last read (or tried), in words: `read 3h ago`. */
function liveWhen(state: MeterState): string {
  switch (state.kind) {
    case "reading":
      return state.at === null
        ? ""
        : ` · read ${formatRelativeTime(new Date(state.at))}`;
    case "read-failed":
      return ` · failed ${formatRelativeTime(new Date(state.at))}`;
    case "not-read-yet":
      return " · not read yet";
    case "not-set-up":
      return " · not set up";
    case "not-held":
      return " · not used";
    // A manual meter's state: never a live one's.
    case "never-entered":
      return "";
    default:
      return state satisfies never;
  }
}

/** What `SourceTag` draws, as one value (its dot's tone and its words). */
export function sourceTagDrawn(item: BillingItem): string {
  const source = item.row.meter.source;
  return source === "live"
    ? `${SOURCE_LABEL[source]}${liveWhen(item.state)} (${liveTone(item.state)})`
    : SOURCE_LABEL[source];
}

/** How the value is known: a dot and its words, the reason on hover. */
export function SourceTag({ item }: { item: BillingItem }): ReactElement {
  const source = item.row.meter.source;
  return (
    <WithTooltip content={SOURCE_HINT[source]}>
      <Stack direction="row" gap="xs" align="center">
        <StatusDot
          {...(source === "manual"
            ? { tone: "neutral", hollow: true }
            : source === "live"
              ? { tone: liveTone(item.state) }
              : { tone: "live" })}
        />
        <Text variant="caption" tone="muted">
          {SOURCE_LABEL[source]}
          {source === "live" && liveWhen(item.state)}
        </Text>
      </Stack>
    </WithTooltip>
  );
}
