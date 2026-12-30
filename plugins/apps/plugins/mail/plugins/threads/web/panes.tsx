import { useEffect, useRef } from "react";
import {
  Pane,
  PaneEndControls,
  PaneLeadControls,
  useOpenPane,
} from "@plugins/primitives/plugins/pane/web";
import { THREADS_VIEW } from "./internal/threads-view";
import { MAIL_OPEN_ROW, openMailView } from "./internal/open-view";
import { MailReaderNotes } from "./slots";
import {
  mailThreads,
  primaryMailAction,
  type MailThreadOp,
} from "@plugins/apps/plugins/mail/plugins/cache/core";
import { PLAIN_GESTURE } from "@plugins/primitives/plugins/link-gesture/core";
import { useSurfaceShortcuts } from "@plugins/primitives/plugins/shortcuts/web";
import { ThreadActions, useMailActions } from "./internal/actions";
import { useListStepper } from "@plugins/primitives/plugins/data-view/plugins/list/web";
import { mailThreadsStepper, stepOffOpenThread } from "./internal/stepper";
import { rowOrStale, useLive } from "@plugins/network/plugins/live/web";
import { foldResource } from "@plugins/network/plugins/live/plugins/live-state/web";
import {
  mailApp,
  mailThreadRoute,
  mailThreadsRoute,
} from "@plugins/apps/plugins/mail/plugins/shell/core";
import { mailThread } from "@plugins/apps/plugins/mail/plugins/reader/core";
import { threadIdKind } from "@plugins/apps/plugins/mail/plugins/provider/core";
import { ThreadReader } from "@plugins/apps/plugins/mail/plugins/reader/web";
import {
  ComposeScope,
  ReplyBox,
  useThreadOutbox,
} from "@plugins/apps/plugins/mail/plugins/compose/web";
import { mailAccountStatus } from "@plugins/apps/plugins/mail/plugins/cache/core";
import { MailScreen } from "./components/mail-screen";
import { labelChips } from "./components/thread-row";
import { LabelChip, threadLabelChips } from "./components/thread-row";
import { useMailboxes } from "./internal/mailboxes";
import { Cluster } from "@plugins/primitives/plugins/css/plugins/cluster/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import {
  ReaderFactCard,
  ReaderSortedChip,
} from "@plugins/apps/plugins/mail/plugins/facts/web";
import { labelOfBundle } from "@plugins/apps/plugins/mail/plugins/sorting/core";
import { bundledLabelOnThread } from "./internal/mailboxes";

/**
 * Mail's index pane — what bare `/mail` shows: the threads list, no pane
 * header (the app sidebar names the active view). The active view is in the
 * URL (`;view.mail.threads=<id>`).
 */
export const mailThreadsPane = Pane.define({
  title: mailApp.name,
  route: mailThreadsRoute,
  app: mailApp,
  appIndex: true,
  // Mail's master column: the list stays beside the thread, a file opened
  // from a row, whatever is left after any close — declared here once, so no
  // pane opened beside it can forget it.
  pinned: true,
  component: MailIndexPaneView,
});

// Each Mail pane carries its compose scope (the Mail surface's inside Mail, its
// own in another app's surface), held by the pane rather than by the reply box
// keyed per thread, so moving to another thread keeps its windows and outbox.
function MailIndexPaneView() {
  return (
    <ComposeScope>
      <MailScreen />
    </ComposeScope>
  );
}

/**
 * One thread, open beside the list: `/mail/thread/<id>` (the reader's
 * `ThreadReader` over `mail.thread`). The list (Mail's pinned index) stays to
 * its left — the index has no URL part, so it is never a column of the route
 * itself — and closing it returns to the list alone. The row opened is the list's selected row. No resolve gate:
 * the reader says loading, gone or not connected itself.
 */
export const mailThreadPane = Pane.define({
  route: mailThreadRoute,
  app: mailApp,
  useResolve: false,
  // No Expand: the list is the app's pinned index, always beside the thread.
  chrome: { promote: false },
  title: { useText: useThreadTitle, fallback: "Conversation" },
  component: MailThreadPaneScoped,
});

function MailThreadPaneScoped() {
  return (
    <ComposeScope>
      <MailThreadPaneView />
    </ComposeScope>
  );
}

function useThreadTitle(params: { threadId: string }): string | undefined {
  const read = useLive(mailThread, { id: threadIdKind.key(params.threadId) });
  if (read.status === "ready") {
    return read.data.subject === "" ? "(no subject)" : read.data.subject;
  }
  // Loading or failed: the pane's own body says which; the title waits.
  return undefined;
}

function MailThreadPaneView() {
  // A lookup key (an old `/mail/thread/<bare gmail id>` URL upgrades to
  // `thread-<id>`); an unknown one reads as gone.
  const threadId = threadIdKind.key(mailThreadPane.useParams().threadId);
  // Null for the frame a swap to another thread is in flight (the route's
  // head is moving): the reader then draws no Close.
  const close = mailThreadPane.useClose();
  // The thread's row (by id: the prediction of an op in flight included):
  // what its actions read — and, unread, it is marked read as it opens.
  const read = useLive(mailThreads, { id: threadId });
  // Not known yet and gone draw the same: no actions (the reader says which).
  const row = rowOrStale(read) ?? null;
  const { run } = useMailActions();
  const markedFor = useRef<string | null>(null);
  useEffect(() => {
    if (row === null || markedFor.current === row.id) return;
    markedFor.current = row.id;
    if (row.unread)
      run({ thread: row }, { kind: "read", unread: false }, { toast: false });
  }, [row, run]);
  // Done, Delete and the rest move the thread away: on to the next thread of
  // the list (the one below, else the one above, as j / k step), or back to
  // the list when there is none. The step runs first, over the rows the list
  // drew with this thread still in them.
  const stepper = useListStepper(mailThreadsStepper);
  const leave =
    close === null
      ? undefined
      : () => stepOffOpenThread(stepper, () => close.open(PLAIN_GESTURE));
  const act = (op: MailThreadOp) => {
    if (row === null) return;
    leave?.();
    run({ thread: row }, op);
  };
  const doneLocked =
    row !== null &&
    row.locked === true &&
    primaryMailAction(row.mailboxes).op === "archive";
  // e: the primary action (Done in the inbox); #: delete — on the open thread.
  useSurfaceShortcuts([
    {
      id: "mail.primary",
      keys: "e",
      label: "Done (the open thread's primary action)",
      group: "Mail",
      // A locked thread's Done is off (`mail/pins`).
      when: () => row !== null && !doneLocked,
      handler: () => {
        if (row !== null && !doneLocked)
          act({ kind: primaryMailAction(row.mailboxes).op });
      },
    },
    {
      // Where "#" is unshifted (UK layouts).
      id: "mail.trash-unshifted",
      keys: "#",
      label: "Delete the open thread",
      group: "Mail",
      when: () => row !== null,
      handler: () => act({ kind: "trash" }),
    },
    {
      id: "mail.trash",
      keys: "shift+#",
      label: "Delete the open thread",
      group: "Mail",
      when: () => row !== null,
      handler: () => act({ kind: "trash" }),
    },
  ]);
  // Sends of this thread on their way: drawn at its end, in place of the
  // draft message each mirrors, until the thread lists the message sent.
  const outbox = useThreadOutbox(threadId);
  const status = useLive(mailAccountStatus);
  // Only the reply box's wording reads it ("Follow up" on your own message).
  const me = foldResource(status, {
    loading: () => null,
    error: () => null,
    ready: (s) => (s.kind === "none" ? null : s.address),
  });
  // The thread's user labels, as its rows show them. Until the labels are
  // read (or when that read failed — the sidebar says so, with Retry) the
  // reader draws none.
  const { state: mailboxes } = useMailboxes();
  // The card's moves (a parcel's other mails, All deliveries): another
  // thread in the reader, another view of the list beside it.
  const openPane = useOpenPane();
  const listView = mailThreadsPane.useIndexViewParam(THREADS_VIEW);
  const listOpenRow = mailThreadsPane.useIndexViewParam(MAIL_OPEN_ROW);
  const threadLink = (id: string) =>
    openPane.to(mailThreadPane, { threadId: id }, { mode: "push" });
  const openView = (viewId: string, rowId?: string) =>
    openMailView(listView, listOpenRow, viewId, rowId);
  const chips =
    row === null || mailboxes.kind !== "ready"
      ? []
      : threadLabelChips(row.mailboxes, labelChips(mailboxes.mailboxes));
  // Where it was sorted (a chip that moves it) beside its labels, and the
  // card of its fact under them (`mail/facts`): only for a thread the list
  // knows, while Mail sorting answers it (the chip reads nothing otherwise).
  const bundleLabel =
    row?.bundle == null || mailboxes.kind !== "ready"
      ? null
      : labelOfBundle(row.bundle);
  const label =
    bundleLabel === null || row === null || mailboxes.kind !== "ready"
      ? null
      : bundledLabelOnThread(bundleLabel, row.mailboxes, mailboxes);
  const inInbox =
    row !== null && primaryMailAction(row.mailboxes).op === "archive";
  return (
    <ThreadReader
      threadId={threadId}
      // The pane's own way out, as every pane draws it: ← at the start while
      // it is drawn alone (a narrow row), × at the end beside the list.
      lead={<PaneLeadControls pane={mailThreadPane} />}
      labels={
        <Stack gap="md">
          <Cluster gap="xs" className="empty:hidden">
            {row !== null && row.sortState !== null ? (
              <ReaderSortedChip threadId={threadId} label={label} />
            ) : null}
            {chips.map((c) => (
              <LabelChip key={c.id} name={c.name} color={c.color} />
            ))}
          </Cluster>
          <ReaderFactCard
            threadId={threadId}
            threadLink={threadLink}
            openView={openView}
            {...(inInbox && !doneLocked
              ? { onDone: () => act({ kind: "archive" }) }
              : {})}
          />
          {/* What other plugins say of the thread (a trip's mail: its trip). */}
          <MailReaderNotes.Render>
            {(note) => (
              <note.component
                threadId={threadId}
                threadLink={threadLink}
                openView={openView}
              />
            )}
          </MailReaderNotes.Render>
        </Stack>
      }
      hide={outbox.hide}
      tail={outbox.tail}
      footer={(thread) => <ReplyBox key={thread.id} thread={thread} me={me} />}
      tools={
        <>
          {row === null ? null : (
            <ThreadActions row={row} place="reader" onLeave={leave} />
          )}
          <PaneEndControls pane={mailThreadPane} />
        </>
      }
    />
  );
}
