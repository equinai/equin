import type { ReactNode } from "react";
import { useConfig, useSetConfig } from "@plugins/config_v2/web";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  cn,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { IconButton } from "@plugins/primitives/plugins/icon-button/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Line } from "@plugins/primitives/plugins/css/plugins/line/web";
import { Center } from "@plugins/primitives/plugins/css/plugins/center/web";
import { rigidClass } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import { DataViewIdentityGlyph } from "@plugins/primitives/plugins/data-view/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { useLive } from "@plugins/network/plugins/live/web";
import { foldResource } from "@plugins/network/plugins/live/plugins/live-state/web";
import { Icon } from "@plugins/ui/plugins/icons/web";
import { useDateFormatter } from "@plugins/fields/plugins/date/plugins/format/web";
import {
  narrowDrawnRows,
  type DataViewFoldGroup,
  type DrawnRows,
} from "@plugins/primitives/plugins/data-view/core";
import type {
  MailFoldSummary,
  MailThreadRow,
} from "@plugins/apps/plugins/mail/plugins/cache/core";
import {
  isParcelId,
  isTripId,
  labelIsBundled,
  labelOfBundle,
  mailBundlesConfig,
  mailTrips,
  type MailBundleId,
} from "@plugins/apps/plugins/mail/plugins/sorting/core";
import type { MailboxId } from "@plugins/apps/plugins/mail/plugins/provider/core";
import {
  listTime,
  shortName,
} from "@plugins/apps/plugins/mail/plugins/shell/core";
import {
  bundleViewId,
  labelViewId,
  MAIL_DELIVERIES_VIEW,
  MAIL_TRIPS_VIEW,
} from "../../core";
import {
  doneAllTooltip,
  useDoneAll,
  useMailActions,
} from "../internal/actions";
import { doneAllTarget } from "../internal/done-all";
import type { MailboxesState } from "../internal/mailboxes";
import { MailRowGrid } from "./thread-row";

const doneAllIcon = symbol("done-all");
const moreIcon = symbol("more-horiz");
const readIcon = symbol("drafts");
const openIcon = symbol("filter-list");
const checkIcon = symbol("check");
const unfoldIcon = symbol("unfold-more");
const chevronIcon = symbol("chevron-right");
const tripIcon = symbol("flight");

/** The fold group as the Mail list hands it: its members are threads. */
type BundleGroup = DataViewFoldGroup<unknown>;

/**
 * The bundle's head — its newest processed thread, the one row the Inbox
 * read answers for the bundle — and what it stands for (`foldSummary`):
 * every processed thread of the bundle, never the rows the list loaded.
 */
export function bundleHeadOf(group: BundleGroup): {
  head: MailThreadRow;
  summary: MailFoldSummary;
} {
  const head = group.head as MailThreadRow;
  if (head.foldSummary === null) {
    throw new Error(
      `mail threads: bundle row "${group.valueKey}" has no head row with a fold summary (the Inbox read folds by fold / foldHead)`,
    );
  }
  return { head, summary: head.foldSummary };
}

/**
 * A bundle's row (DataView's `foldBy.renderRow`): the thread row's own grid
 * (`MailRowGrid`), so it lines up with the mail around it — its name and
 * count where a sender is ("+" while Mail has not processed the whole Inbox
 * yet), how many of its conversations are unread and who wrote them (first
 * names, at most four) where a subject is, a faint chevron among the marks,
 * its newest mail's time where a time is. All of it is the whole bundle's
 * (`foldSummary`), however far the list has paged.
 */
export function BundleRow({
  group,
  open,
  now,
}: {
  group: BundleGroup;
  open: boolean;
  now: Date;
}): ReactNode {
  const fmt = useDateFormatter();
  const { head, summary } = bundleHeadOf(group);
  const unread = summary.unread;
  const names = [...new Set(summary.senders.map(shortName))].join(", ");
  const count = `${summary.count}${summary.more ? "+" : ""}`;
  // A trip's row leads with its latest change ("Return flight moved to
  // 18:20"), sorting's own words; not known yet, or no change: nothing.
  const tripRead = useLive(mailTrips);
  const news = isTripId(group.valueKey)
    ? foldResource(tripRead, {
        loading: () => null,
        error: () => null,
        ready: (rows) =>
          rows.find((t) => t.id === group.valueKey)?.detail.news?.text ?? null,
      })
    : null;
  const said = [news, names].filter((x) => x !== null && x !== "").join(" · ");
  return (
    <MailRowGrid
      who={
        <>
          <Text variant="label" className="font-medium text-muted-foreground">
            {group.label}
          </Text>
          <Text
            variant="caption"
            tone="faint"
            className={cn("tabular-nums", rigidClass())}
            aria-label={`${count} conversations`}
          >
            {count}
          </Text>
        </>
      }
      subject={
        <Line>
          <Text variant="label" tone="faint">
            {unread > 0 ? (
              <span className="font-medium text-foreground">{`${unread} new`}</span>
            ) : null}
            {unread > 0 && said !== "" ? " · " : null}
            {said}
          </Text>
        </Line>
      }
      // Stacked (the reader open beside the list) it would be a line of its
      // own: the row's lift says it is open there.
      marksWideOnly
      marks={
        <Icon
          icon={chevronIcon}
          aria-hidden
          className={cn(
            "size-3.5 text-faint-foreground transition-transform motion-reduce:transition-none",
            open && "rotate-90",
          )}
        />
      }
      time={
        <Text variant="caption" tone="faint" className="tabular-nums">
          {listTime(head.date, now, fmt)}
        </Text>
      }
    />
  );
}

/** A bundle's glyph in an avatar's box (DataView's `foldBy.renderLeading`):
 *  its icon, in its colour, where a thread row has its sender's initials. */
export function BundleGlyph({ group }: { group: BundleGroup }): ReactNode {
  return (
    <Center axis="both" aria-hidden className={cn("size-6", rigidClass())}>
      <DataViewIdentityGlyph identity={group.identity} />
    </Center>
  );
}

/**
 * A bundle row's own actions (its hover cluster, the prototype's): ⋯ —
 * Show as a bundle (a label's), Mark all as read, Open as a view (a label:
 * Open label) — and Done all, with Undo. Done all and Mark all as read act on
 * the conversations the OPEN bundle draws (`drawn`), and are offered only
 * then: a closed one shows none, and those behind "Show more" are left.
 */
export function BundleActions({
  group,
  drawn,
  mailboxes,
  openView,
}: {
  group: BundleGroup;
  drawn: DrawnRows<MailThreadRow>;
  mailboxes: MailboxesState;
  openView: (viewId: string, rowId?: string) => void;
}): ReactNode {
  const { run } = useMailActions();
  const doneAll = useDoneAll();
  const value = group.valueKey;
  const target = doneAllTarget(drawn);
  const unread = narrowDrawnRows(drawn, (t) => t.unread);
  const label = labelOfBundle(value);
  const parcel = isParcelId(value);
  const trip = isTripId(value);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <IconButton icon={moreIcon} label={`${group.label} options`} />
          }
        />
        <DropdownMenuContent align="end">
          {label !== null ? (
            <>
              <LabelBundleToggle label={label} mailboxes={mailboxes} />
              <DropdownMenuSeparator />
            </>
          ) : null}
          {drawn.rows.length > 0 ? (
            <DropdownMenuItem
              disabled={unread.rows.length === 0}
              onClick={() =>
                run({ drawn: unread }, { kind: "read", unread: false })
              }
            >
              <Icon icon={readIcon} />
              Mark all as read
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem
            onClick={() =>
              // A trip opens in Trips on itself.
              trip
                ? openView(MAIL_TRIPS_VIEW.id, value)
                : openView(
                    label !== null
                      ? labelViewId(label as MailboxId)
                      : parcel
                        ? MAIL_DELIVERIES_VIEW.id
                        : bundleViewId(value as MailBundleId),
                  )
            }
          >
            <Icon icon={trip ? tripIcon : openIcon} />
            {label !== null
              ? "Open label"
              : trip
                ? "Open in Trips"
                : parcel
                  ? "Open in Deliveries"
                  : "Open as a view"}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {target === null ? null : (
        <IconButton
          icon={doneAllIcon}
          label="Done all"
          tooltip={doneAllTooltip(target)}
          onClick={() => doneAll(target)}
        />
      )}
    </>
  );
}

/**
 * A label's "Show as a bundle" switch (the bundle row's and the sidebar
 * label's ⋯ menu): its own setting in `mail-bundles`, written for this label
 * — a sub-label follows it unless it has its own. Mail re-folds at once (the
 * bundle is read from the labels and the setting, never stored).
 */
export function LabelBundleToggle({
  label,
  mailboxes,
}: {
  label: string;
  mailboxes: MailboxesState;
}): ReactNode {
  const settings = useConfig(mailBundlesConfig);
  const setConfig = useSetConfig(mailBundlesConfig);
  const on =
    mailboxes.kind === "ready" &&
    labelIsBundled(label, mailboxes.byId as never, settings);
  return (
    <DropdownMenuItem
      onClick={() => setConfig("labels", { ...settings.labels, [label]: !on })}
    >
      <Icon icon={on ? checkIcon : unfoldIcon} />
      Show as a bundle
    </DropdownMenuItem>
  );
}
