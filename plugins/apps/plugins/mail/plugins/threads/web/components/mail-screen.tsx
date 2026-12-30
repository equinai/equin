import { useMemo, useRef, type ReactNode } from "react";
import { useSurfaceShortcuts } from "@plugins/primitives/plugins/shortcuts/web";
import { focusElement } from "@plugins/primitives/plugins/dom/plugins/scroll-reveal/web";
import {
  DataViewSwitcher,
  fieldOverrides,
  liveDataSource,
  type DataViewLiveSourceProps,
} from "@plugins/primitives/plugins/data-view/web";
import { useConfigResult } from "@plugins/config_v2/web";
import { mailSortingConfig } from "@plugins/apps/plugins/mail/plugins/sorting/core";
import type {
  DataViewReadFailure,
  DataViewSection,
  DataViewTail,
  DrawnRows,
} from "@plugins/primitives/plugins/data-view/core";
import { ThreadsTail } from "./threads-tail";
import {
  foldResource,
  ResourceError,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import {
  PaneScroll,
  useOpenPane,
  usePaneViewParam,
} from "@plugins/primitives/plugins/pane/web";
import { Center } from "@plugins/primitives/plugins/css/plugins/center/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { MailProviderConnect } from "@plugins/apps/plugins/mail/plugins/provider/web";
import { MailProviderChoice } from "@plugins/apps/plugins/mail/plugins/cache/web";
import {
  mailThreads,
  type MailThreadRow,
  type MailThreadsRefusal,
} from "@plugins/apps/plugins/mail/plugins/cache/core";
import { labelOfView, MAIL_INBOX_VIEW, MAIL_PENDING_VIEW } from "../../core";
import { BundleActions, BundleGlyph, BundleRow } from "./bundle-row";
import type { DataViewFoldGroup } from "@plugins/primitives/plugins/data-view/core";
import {
  roleMailboxId,
  threadIdKind,
} from "@plugins/apps/plugins/mail/plugins/provider/core";
import { clause } from "@plugins/network/plugins/live/plugins/filter/core";
import { useMailboxes } from "../internal/mailboxes";
import { mailThreadPane } from "../panes";
import { useSortFieldOverrides } from "../internal/sort-fields";
import {
  MailBundle,
  MailSources,
  type MailBundleProps,
  type MailHostProps,
} from "../slots";
import { threadRowParts, threadSelection } from "./thread-members";
import { SectionDoneAll, useMailActions } from "../internal/actions";
import { mailThreadsStepper } from "../internal/stepper";
import { doneAllTarget } from "../internal/done-all";
import { THREADS_VIEW } from "../internal/threads-view";
import { MAIL_OPEN_ROW, openMailView } from "../internal/open-view";
import { MAIL_MEASURE, mailToolbar } from "./mail-toolbar";
import { labelChips, type ThreadRowContext } from "./thread-row";

/**
 * Every view's threads: the live window of `mail.threads`, the search box
 * being the provider's own search (`query`, Gmail's operators and all, over
 * the whole mailbox). A search runs over all mail but spam and trash
 * (`searchEverywhere`) unless the user narrows it to the active view.
 */
export const threadsSource = liveDataSource(mailThreads, {
  surface: THREADS_VIEW,
  unscoped: {
    reason:
      "served external from the Mail cache, whose windows the mail provider answers — a custom column is a Postgres side table joined into a routed SQL window, which an external window cannot join",
  },
  searchable: ["query"],
  searchEverywhere: {
    where: clause("mailboxes", "hasNone", [
      roleMailboxId("spam"),
      roleMailboxId("trash"),
    ]),
    label: "All mail",
  },
  fixedOrder: {
    reason:
      "the mail provider lists threads newest first, and the app keeps no copy of the mailbox to reorder (design §4)",
  },
});

/** Sent and Drafts are read by who they went to. */
const RECIPIENT_VIEWS = new Set(["sent", "drafts"]);

/**
 * The Mail app's whole index pane: the threads list over the Mail surface's
 * sources (`MailSources` — the threads, and Upcoming while Mail sorting is
 * on), its search box and controls drawn by the mail toolbar. Its views are
 * held above the app (`MailViewsScope`) and listed by the app sidebar.
 */
export function MailScreen(): ReactNode {
  const { state: mailboxes, options } = useMailboxes();
  // Whether Mail sorting is on (the Inbox folds into bundles); a failed read
  // of the switch fails the pane, as `useConfig` would.
  const sorting = foldResource(useConfigResult(mailSortingConfig), {
    loading: () => false,
    error: (err): boolean => {
      throw err;
    },
    ready: (c) => c.enabled,
  });
  // The active view, as the pane URL names it (absent: the Inbox, the
  // surface's default) — the URL is derived from what is on screen.
  const viewParamRead = usePaneViewParam(THREADS_VIEW);
  const viewParam = viewParamRead?.value;
  // The row a move into the view asked to show ("Open in Trips").
  const openRowRead = usePaneViewParam(MAIL_OPEN_ROW);
  // The thread open beside the list is the selected row; a row opens its thread.
  const openPane = useOpenPane();
  const openParam = mailThreadPane.useRouteEntry()?.params.threadId;
  const openThreadId =
    openParam === undefined ? undefined : threadIdKind.key(openParam);
  const activeViewId = viewParam?.split("~")[0] ?? MAIL_INBOX_VIEW.id;

  const hostProps = useMemo(
    (): MailHostProps => ({
      mailboxes,
      labelOptions: options,
      activeViewId,
      openThreadId,
      threadLink: (threadId) =>
        openPane.to(mailThreadPane, { threadId }, { mode: "push" }),
      sorting,
      openView: (viewId, rowId) => {
        if (viewParamRead === null || openRowRead === null) {
          throw new Error(
            "MailScreen: the Mail list is outside a pane, so it has no view address to switch",
          );
        }
        openMailView(viewParamRead, openRowRead, viewId, rowId);
      },
      openRowId: openRowRead?.value,
    }),
    [
      mailboxes,
      options,
      activeViewId,
      openThreadId,
      openPane,
      sorting,
      viewParamRead,
      openRowRead,
    ],
  );

  // /: the search box (e and # are the open thread's: its pane's).
  const root = useRef<HTMLDivElement>(null);
  useSurfaceShortcuts([
    {
      id: "mail.search",
      keys: "/",
      label: "Search mail",
      group: "Mail",
      handler: () => focusSearch(),
    },
    {
      // Where "/" is shifted (German layouts).
      id: "mail.search-shifted",
      keys: "shift+/",
      label: "Search mail",
      group: "Mail",
      handler: () => focusSearch(),
    },
  ]);
  function focusSearch() {
    focusElement(
      root.current?.querySelector<HTMLInputElement>("[data-mail-search] input"),
      { reveal: true },
    );
  }

  // The pane has no chrome (the app sidebar names the view), so it opens its
  // own one scroll: the DataView never owns one. Owned by the scroll owner:
  // the reader's row (the focused one first) stays where it is as pages land
  // and leave above it, sections fold and rows go Done (plan task 8).
  return (
    <PaneScroll>
      <div ref={root} className="contents">
        <DataViewSwitcher
          storageKey={THREADS_VIEW}
          sources={MailSources}
          hostProps={hostProps}
          switcherForm="none"
          toolbar={mailToolbar}
          searchPlaceholder="Search mail"
          measure={MAIL_MEASURE}
        />
      </div>
    </PaneScroll>
  );
}

/**
 * The threads: every view naming no source — the built-ins, the labels, the
 * user's own. Rows are threads, always newest first.
 */
export function ThreadsSource({
  hostProps,
  source,
  render,
}: DataViewLiveSourceProps<MailHostProps, typeof threadsSource>): ReactNode {
  const {
    mailboxes,
    labelOptions,
    activeViewId,
    openThreadId,
    threadLink,
    sorting,
    openView,
  } = hostProps;
  const { run } = useMailActions();
  // Which bundle kinds draw parts of their own (a parcel, a trip).
  const bundleOf = MailBundle.useMatch();
  const sortFields = useSortFieldOverrides(mailboxes);
  const now = useMemo(() => new Date(), []);
  const rowCtx = useMemo(
    (): ThreadRowContext => ({
      labels:
        mailboxes.kind === "ready"
          ? labelChips(mailboxes.mailboxes)
          : new Map(),
      viewLabel: labelOfView(activeViewId),
      names: RECIPIENT_VIEWS.has(activeViewId) ? "recipients" : "senders",
      now,
    }),
    [mailboxes, activeViewId, now],
  );
  const overrides = useMemo(
    () =>
      fieldOverrides(mailThreads, {
        from: { width: "12rem" },
        to: { visible: false },
        date: { label: "Received", width: "6rem" },
        mailboxes: {
          label: "Labels",
          optionsResult: labelOptions,
          // The standard tags editor (the tag picker over the labels): the
          // labels it added and removed, as one labels op. Roles are `fixed`
          // options, which it neither offers nor removes.
          onEditValues: (row, next) => {
            const add = next.filter((id) => !row.mailboxes.includes(id));
            const remove = row.mailboxes.filter((id) => !next.includes(id));
            run(
              { thread: row },
              { kind: "labels", add, remove },
              { toast: false },
            );
          },
        },
        unread: { visible: false },
        // No starring in Mail (the user's call): never shown, never a rule.
        starred: { visible: false, filterable: false, groupable: false },
        hasAttachment: { label: "Attachment", visible: false },
        query: { visible: false, filterable: false, groupable: false },
        // Drawn by the row itself (a quiet lock / pin by the time).
        locked: { visible: false, groupable: false },
        pinned: { visible: false, groupable: false },
        // The fold's head mark: what the Inbox read folds by, never a column.
        foldHead: { visible: false, filterable: false, groupable: false },
        // A thread's parcel / trip: what a Deliveries or Trips row reads its
        // threads by, never a column or a rule of a mail view.
        parcel: { visible: false, filterable: false, groupable: false },
        trip: { visible: false, filterable: false, groupable: false },
        ...sortFields,
      }),
    [labelOptions, run, sortFields],
  );
  // A thread draws as it does under any bundle (`threadRowParts`).
  const parts = useMemo(
    () => threadRowParts(rowCtx, threadLink),
    [rowCtx, threadLink],
  );
  const viewOptions = useMemo(
    () => ({
      list: {
        renderRow: parts.renderRow,
        bodyControls: parts.bodyControls,
        renderLeading: parts.renderLeading,
        lines: 1 as const,
        leadAlign: parts.leadAlign,
        // Each day is one card, as in the prototype.
        frame: "section" as const,
        // j / k open the next / previous thread (marked read as it opens);
        // the open thread's Done steps through the same stepper.
        stepKeys: mailThreadsStepper,
      },
    }),
    [parts],
  );

  // Checkbox selection, its actions in a bar at the foot of the list.
  const inTrash = activeViewId === "trash";
  const selection = useMemo(() => threadSelection(inTrash), [inTrash]);

  // The Inbox's bundle rows (the fold by Bundle), each drawn by its kind
  // (`MailBundle`: a parcel's, a trip's) — else the bundle row: who wrote,
  // how many are new, the newest mail's time. Open, its body (a trip's
  // itinerary) above its threads, which are always the list's own rows.
  const foldBy = useMemo(() => {
    if (!sorting) return undefined;
    const props = (
      group: DataViewFoldGroup<unknown>,
      open: boolean,
    ): MailBundleProps => ({ group, open, host: hostProps });
    return {
      renderRow: (
        group: DataViewFoldGroup<unknown>,
        { open }: { open: boolean },
      ) =>
        bundleOf(props(group, open)) === undefined ? (
          <BundleRow group={group} open={open} now={now} />
        ) : (
          <MailBundle.Dispatch {...props(group, open)} />
        ),
      renderLeading: (group: DataViewFoldGroup<unknown>) => {
        const Leading = bundleOf(props(group, false))?.Leading;
        return Leading === undefined ? (
          <BundleGlyph group={group} />
        ) : (
          <Leading {...props(group, false)} />
        );
      },
      // What a bundle row stands for: its head's summary of the
      // whole bundle (the cache's), not the rows the list loaded.
      headSummary: (row: unknown) => {
        const summary = (row as MailThreadRow).foldSummary;
        if (summary === null) {
          throw new Error(
            "mail threads: a bundle head row without its fold summary",
          );
        }
        return { count: summary.count, more: summary.more };
      },
      renderActions: (
        group: DataViewFoldGroup<unknown>,
        drawn: DrawnRows<unknown>,
      ) => {
        const Actions = bundleOf(props(group, false))?.Actions;
        return (
          <>
            {Actions === undefined ? null : (
              <Actions {...props(group, false)} />
            )}
            <BundleActions
              group={group}
              drawn={drawn as DrawnRows<MailThreadRow>}
              mailboxes={mailboxes}
              openView={openView}
            />
          </>
        );
      },
      // A kind with a body of its own (a trip's itinerary) opens onto it,
      // above its threads; any other, onto its threads.
      renderOpen: (group: DataViewFoldGroup<unknown>) => {
        const Body = bundleOf(props(group, true))?.Body;
        return Body === undefined
          ? undefined
          : { body: <Body {...props(group, true)} />, members: true };
      },
    };
  }, [sorting, now, mailboxes, openView, bundleOf, hostProps]);

  return render<MailThreadRow>({
    source,
    // The list's end speaks only while the user waits on older mail
    // (checking, paused on Gmail) or must act (a failure).
    footnote: (tail: DataViewTail) => <ThreadsTail tail={tail} />,
    ...(foldBy === undefined ? {} : { foldBy }),
    overrides,
    extraFields: parts.fields,
    viewOptions,
    errorState: refusalState,
    selectedRowId: openThreadId,
    rowActivation: parts.rowActivation,
    emptyState: (
      <EmptyMail
        inbox={activeViewId === MAIL_INBOX_VIEW.id}
        pending={activeViewId === MAIL_PENDING_VIEW.id}
      />
    ),
    itemActions: parts.itemActions,
    selection,
    headerActions: doneAllAction,
  });
}

/** Each day's Done all, in its header (what it draws; locked threads kept). */
function doneAllAction(
  _section: DataViewSection<unknown>,
  drawn: DrawnRows<unknown>,
): ReactNode {
  const target = doneAllTarget(drawn as DrawnRows<MailThreadRow>);
  return target === null ? null : <SectionDoneAll target={target} />;
}

/** A refused window, by its code: not connected draws the provider's fix. */
function refusalState(failure: DataViewReadFailure): ReactNode | undefined {
  const { error } = failure;
  if (!(error instanceof ResourceError)) return undefined;
  const code = error.code as MailThreadsRefusal | null;
  if (code === "provider-not-chosen") {
    return <MailProviderChoice message={error.message} />;
  }
  if (code !== "not-connected") return undefined;
  return <MailProviderConnect message={error.message} />;
}

/** Ready, and no thread: the Inbox is done, Pending all sorted; any other view is empty. */
function EmptyMail({
  inbox,
  pending,
}: {
  inbox: boolean;
  pending: boolean;
}): ReactNode {
  return (
    <Center axis="horizontal" className="py-2xl">
      <Stack gap="lg" align="center">
        {inbox ? (
          <span
            aria-hidden
            className="size-27.5 rounded-full"
            style={{
              background:
                "radial-gradient(circle, color-mix(in srgb, #d4854f 80%, var(--card)) 0 38%, color-mix(in srgb, #d4854f 35%, var(--background)) 39% 55%, color-mix(in srgb, #d4854f 14%, var(--background)) 56% 70%, transparent 71%)",
            }}
          />
        ) : null}
        <Stack gap="2xs" align="center">
          <Text variant="heading">
            {inbox ? "All done" : pending ? "All sorted" : "Nothing here"}
          </Text>
          {inbox ? (
            <Text variant="body" tone="faint">
              Nothing needs you right now.
            </Text>
          ) : pending ? (
            <Text variant="body" tone="faint">
              Every mail has been sorted.
            </Text>
          ) : null}
        </Stack>
      </Stack>
    </Center>
  );
}
