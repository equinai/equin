import type { ReactElement, ReactNode } from "react";
import {
  billingMeterHistory,
  formatMoney,
  meterLevel,
  periodKey,
  periodStartsAt,
  refreshMeter,
  setLiveMeterHeld,
  type CountedQuotaDecl,
  type MeterStatus,
  type QuotaReading,
  type Reading as ReadingValue,
} from "@plugins/integrations/plugins/billing/core";
import { useLive } from "@plugins/network/plugins/live/web";
import { useFetchEndpoint } from "@plugins/infra/plugins/endpoints/web";
import { Badge } from "@plugins/primitives/plugins/css/plugins/badge/web";
import { Meter } from "@plugins/primitives/plugins/css/plugins/meter/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Button } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { Placeholder } from "@plugins/primitives/plugins/css/plugins/placeholder/web";
import { Loading } from "@plugins/primitives/plugins/loading/web";
import { PaneMessage } from "@plugins/primitives/plugins/pane/web";
import { Part } from "@plugins/primitives/plugins/css/plugins/surface-parts/web";
import { NewTabButton } from "@plugins/primitives/plugins/link-gesture/plugins/new-tab/web";
import {
  matchResource,
  ResourceErrorInline,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import { formatRelativeTime } from "@plugins/primitives/plugins/relative-time/web";
import { useDateFormatter } from "@plugins/fields/plugins/date/plugins/format/web";
import type { DateFormatter } from "@plugins/fields/plugins/date/plugins/format/core";
import {
  everyText,
  FAILURE_LABEL,
  formatDay,
  KIND_LABEL,
  meterTone,
  num,
  isBilled,
  needsLook,
  readingWhen,
  sourceHint,
  STATUS_LABEL,
  STATUS_TONE,
  type BillingItem,
} from "../internal/present";
import { useBillingItems } from "./billing-view";
import { SourceTag } from "./meter-cells";
import { PaceChart } from "./pace-chart";

/** How many earlier periods the detail lists: the recent trend, not the whole record. */
const EARLIER_PERIODS = 6;

/** One meter in full, read from the (already loaded) collection. */
export function MeterDetail({ id }: { id: string }): ReactElement {
  const { result, items, now } = useBillingItems();
  const stand = (node: ReactNode) => (
    <Part.StandIn>
      <PaneMessage>{node}</PaneMessage>
    </Part.StandIn>
  );
  switch (result.status) {
    case "loading":
      return stand(<Loading variant="rows" />);
    case "error":
      return stand(
        <ResourceErrorInline
          variant="block"
          subject="the billing meters"
          error={result.error}
          refetch={result.refetch}
        />,
      );
    case "ready":
      break;
  }
  const item = items.find((i) => i.row.id === id);
  if (item === undefined)
    return stand(
      <Placeholder tone="error">
        No meter {id}: it is not declared here.
      </Placeholder>,
    );
  return <MeterDetailBody item={item} now={now} />;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Stack direction="row" gap="md" justify="between" align="center">
      <Text variant="caption" tone="muted">
        {label}
      </Text>
      <Text variant="caption" tone="strong">
        {children}
      </Text>
    </Stack>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Stack gap="xs">
      <Text variant="eyebrow" tone="muted">
        {title}
      </Text>
      {children}
    </Stack>
  );
}

function MeterDetailBody({
  item,
  now,
}: {
  item: BillingItem;
  now: Date;
}): ReactElement {
  const { row, state, status } = item;
  const decl = row.meter;
  const dates = useDateFormatter();
  return (
    <Stack gap="xl">
      <Stack gap="xs">
        <Text as="h2" variant="heading">
          {row.label}
        </Text>
        <Stack direction="row" gap="xs" align="center" wrap>
          <Text tone="muted">
            {row.provider} · {KIND_LABEL[row.kind]}
          </Text>
          {needsLook(status) && (
            <Badge variant={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Badge>
          )}
        </Stack>
      </Stack>

      {state.kind === "not-held" ? (
        <Placeholder tone="muted">
          You said you don't use this ({formatDay(dates, state.at, now)}). It is
          left out of every total and is never read.
        </Placeholder>
      ) : state.kind === "not-set-up" ? (
        // The detail is the remedy: what to connect or sign in to.
        <Stack gap="xs">
          <Placeholder tone="muted">Not set up: {state.detail}</Placeholder>
          <Text variant="caption" tone="muted">
            If you don't use this service, say so below.
          </Text>
        </Stack>
      ) : state.kind === "not-read-yet" ? (
        <Placeholder tone="muted">
          Not read yet: its first read is queued. Refresh now reads it at once.
        </Placeholder>
      ) : state.kind === "read-failed" ? (
        <Stack gap="md">
          {/* The detail says what to set up: the remedy, shown first. */}
          <Placeholder tone="error">
            {FAILURE_LABEL[state.reason]}: {state.detail}
          </Placeholder>
          {state.last === null ? (
            <Text variant="caption" tone="muted">
              It has never been read: there is no value to show.
            </Text>
          ) : (
            <Section
              title={`Last read ${formatRelativeTime(new Date(state.last.at))} · may no longer hold`}
            >
              <Reading
                item={item}
                reading={state.last.reading}
                status={meterLevel(decl, state.last.reading)}
                now={now}
                dates={dates}
              />
            </Section>
          )}
        </Stack>
      ) : (
        <Reading
          item={item}
          reading={state.reading}
          status={status}
          now={now}
          dates={dates}
        />
      )}

      {state.kind === "reading" && state.staleSince !== null && (
        <Placeholder tone="muted">
          Out of date since {formatDay(dates, state.staleSince, now)}: two of
          its read intervals passed with no new read, so this value may no
          longer hold. Refresh now asks again.
        </Placeholder>
      )}

      {decl.source === "counted" &&
        decl.by === "client" &&
        state.kind === "reading" && (
        <CountedHistory
          id={row.id}
          decl={decl}
          reading={state.reading as QuotaReading}
          now={now}
        />
      )}

      <Section title="Source">
        <SourceTag item={item} />
        <Text variant="caption" tone="muted">
          {sourceHint(item)}
        </Text>
        {decl.source === "live" && (
          <Text variant="caption" tone="muted">
            Read {everyText(decl.everyMinutes)}: {decl.cadence}
          </Text>
        )}
        {state.kind === "reading" && state.at !== null && (
          <Text variant="caption" tone="faint">
            {decl.source === "live" ? "Read" : "Last counted"}{" "}
            {formatDay(dates, state.at, now)}
          </Text>
        )}
        {state.kind === "not-set-up" && (
          <Text variant="caption" tone="faint">
            Last tried {formatDay(dates, state.at, now)}
          </Text>
        )}
        {state.kind === "read-failed" && (
          <Text variant="caption" tone="faint">
            Last tried {formatDay(dates, state.at, now)}
            {state.last !== null &&
              ` · last read ${formatDay(dates, state.last.at, now)}`}
          </Text>
        )}
      </Section>

      <Actions item={item} />
    </Stack>
  );
}

/**
 * The big number, the bar, and when it next changes — of the meter's current
 * reading, or of a live meter's last one while its read fails (`status` the
 * old reading's own level then).
 */
function Reading({
  item,
  reading: r,
  status,
  now,
  dates,
}: {
  item: BillingItem;
  reading: ReadingValue;
  status: MeterStatus;
  now: Date;
  dates: DateFormatter;
}) {
  const tone = meterTone(status);
  const when = readingWhen(r);
  const [big, small, share]: [string, string, number | null] =
    r.kind === "quota"
      ? [
          num(r.used),
          r.limit > 0
            ? `/ ${num(r.limit)} ${r.unit}`
            : `${r.unit} · switched off`,
          r.limit > 0 ? r.used / r.limit : null,
        ]
      : r.kind === "plan"
        ? [formatMoney(r.price), `/ ${r.per}`, null]
        : r.kind === "balance"
          ? r.total === null
            ? // Topped up at will: no total, so no edge and no bar.
              [formatMoney(r.left), "left", null]
            : [
                formatMoney(r.left),
                `left of ${formatMoney(r.total)}`,
                r.total.micros > 0 ? r.left.micros / r.total.micros : null,
              ]
          : [
              formatMoney(r.amount),
              r.budget === null ? "this period" : `of ${formatMoney(r.budget)}`,
              r.budget !== null && r.budget.micros > 0
                ? r.amount.micros / r.budget.micros
                : null,
            ];
  return (
    <Stack gap="sm">
      <Text variant="title">
        {big}{" "}
        <Text variant="body" tone="muted">
          {small}
        </Text>
      </Text>
      {share !== null && (
        <Meter
          value={share}
          tone={r.kind === "balance" && status === "ok" ? "success" : tone}
          label={`${big} ${small}`}
        />
      )}
      {r.kind === "spend" && !isBilled(item) && (
        <Text variant="caption" tone="muted">
          Not billed: a plan pays for it. This is what the same use would cost
          at the provider's API prices, left out of pay-as-you-go.
        </Text>
      )}
      {r.kind === "plan" && r.extra !== null && (
        <Fact label={`Limit (${r.extra.unit})`}>
          {num(r.extra.used)} / {num(r.extra.limit)}
        </Fact>
      )}
      {when !== null && (
        <Fact label={when.verb}>{formatDay(dates, when.at, now)}</Fact>
      )}
      {item.row.account !== "" && (
        <Fact label="Account">{item.row.account}</Fact>
      )}
    </Stack>
  );
}

/** A counted quota's period so far against its cap, with its pace, and its past periods. */
function CountedHistory({
  id,
  decl,
  reading,
  now,
}: {
  id: string;
  decl: CountedQuotaDecl;
  reading: QuotaReading;
  now: Date;
}) {
  const history = useLive(billingMeterHistory, { meter: id });
  const key = periodKey(decl.period, now);
  const start = periodStartsAt(decl.period, key);
  const resetsAt =
    reading.resetsAt === null ? null : new Date(reading.resetsAt);
  // The reading's forecast (billing core's meterState): drawn as the pace
  // line only — the meter's status reads what is used, never this.
  const pace = reading.forecastAtReset;
  return (
    <>
      {start !== null && resetsAt !== null && (
        <Section title="This period · cap dotted, pace dashed">
          <PaceChart
            used={reading.used}
            limit={reading.limit}
            unit={reading.unit}
            start={start}
            now={now}
            resetsAt={resetsAt}
            pace={pace}
          />
          {pace !== null && (
            <Fact label="On pace for">
              <Text tone={pace > reading.limit ? "destructive" : "default"}>
                {num(pace)} {reading.unit}
              </Text>
            </Fact>
          )}
          {pace !== null && pace > reading.limit && (
            <Fact label="Over by">
              {num(pace - reading.limit)} {reading.unit}
            </Fact>
          )}
          <Text variant="caption" tone="faint">
            {decl.onLimit === "block"
              ? "At the limit, calls are refused until it resets."
              : decl.onLimit === "overage-budget"
                ? "Past the limit, calls are paid as overage up to the monthly overage budget, then refused until it resets."
                : "Past the limit, calls go through and are paid as overage."}
          </Text>
        </Section>
      )}
      <Section title="Earlier periods">
        {matchResource(history, {
          loading: () => <Loading variant="rows" />,
          ready: (h) => {
            const past = h.counts
              .filter((c) => c.periodKey !== key)
              .slice(0, EARLIER_PERIODS);
            return past.length === 0 ? (
              <Text variant="caption" tone="muted">
                None counted yet.
              </Text>
            ) : (
              past.map((c) => (
                <Fact key={c.periodKey} label={c.periodKey}>
                  {num(c.units)} / {num(decl.limit)} {decl.unit}
                </Fact>
              ))
            );
          },
        })}
      </Section>
    </>
  );
}

/** Open provider billing; for a live meter, read it now or say it is not used. */
function Actions({ item }: { item: BillingItem }) {
  const { row, state } = item;
  const fetchEndpoint = useFetchEndpoint();
  const decl = row.meter;
  return (
    <Stack direction="row" gap="sm" wrap align="center">
      <NewTabButton href={row.consoleUrl} variant="default">
        Open provider billing
      </NewTabButton>
      {decl.source === "live" && state.kind !== "not-held" && (
        // Queues the read; its new state arrives live through billing.meters.
        <Button
          variant="outline"
          onClick={async () => {
            await fetchEndpoint(refreshMeter, {}, { body: { meter: row.id } });
          }}
        >
          Refresh now
        </Button>
      )}
      {decl.source === "live" && (
        // Not held: never read, out of every total. Taking it back reads it
        // on the next beat (or Refresh now).
        <Button
          variant="ghost"
          onClick={async () => {
            await fetchEndpoint(
              setLiveMeterHeld,
              {},
              { body: { meter: row.id, held: state.kind === "not-held" } },
            );
          }}
        >
          {state.kind === "not-held" ? "I use this" : "I don't use this"}
        </Button>
      )}
    </Stack>
  );
}
