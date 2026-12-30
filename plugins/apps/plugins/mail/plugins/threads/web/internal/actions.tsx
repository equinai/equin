import { useState, type ReactNode } from "react";
import { writeRows } from "@plugins/network/plugins/live/plugins/optimistic-mutation/web";
import { useFetchEndpoint } from "@plugins/infra/plugins/endpoints/web";
import { useToast } from "@plugins/shell/plugins/notifications/web";
import { IconButton } from "@plugins/primitives/plugins/icon-button/web";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { Icon } from "@plugins/ui/plugins/icons/web";
import { Line } from "@plugins/primitives/plugins/css/plugins/line/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { TagPickerPopover } from "@plugins/tag-tree/plugins/picker/web";
import {
  setMailPin,
  type MailMark,
} from "@plugins/apps/plugins/mail/plugins/pins/core";
import {
  applyMailOp,
  applyMailThreadOp,
  mailAccountStatus,
  type MailOpApplied,
  inMailTrash,
  mailOpColumns,
  mailThreads,
  primaryMailAction,
  type MailThreadOp,
  type MailThreadRow,
} from "@plugins/apps/plugins/mail/plugins/cache/core";
import { useLive } from "@plugins/network/plugins/live/web";
import { NewTabMenuItem } from "@plugins/primitives/plugins/link-gesture/plugins/new-tab/web";
import { useThreadWebUrl } from "@plugins/apps/plugins/mail/plugins/provider/web";
import {
  threadIdKind,
  type ThreadId,
} from "@plugins/apps/plugins/mail/plugins/provider/core";
import { foldResource } from "@plugins/network/plugins/live/plugins/live-state/web";
import { resortMailThread } from "@plugins/apps/plugins/mail/plugins/sorting/core";
import { useMailLabelSource } from "./label-source";
import type { DrawnRows } from "@plugins/primitives/plugins/data-view/core";
import type { DoneAllTarget } from "./done-all";

const labelIcon = symbol("label");
const deleteIcon = symbol("delete");
const doneIcon = symbol("check");
const inboxIcon = symbol("inbox");
const restoreIcon = symbol("restore-from-trash");
const notSpamIcon = symbol("report-off");
const readIcon = symbol("drafts");
const unreadIcon = symbol("mark-email-unread");
const pinIcon = symbol("keep");
const lockIcon = symbol("lock");
const moreIcon = symbol("more-horiz");
const doneAllIcon = symbol("done-all");
const resortIcon = symbol("auto-awesome");

/** The facts a triage op reads of a thread (any row of `mail.threads`). */
export type MailActionRow = Pick<
  MailThreadRow,
  "id" | "mailboxes" | "unread" | "locked" | "pinned" | "sortState"
>;

/**
 * "Sort again": the thread's received mail asked of the model afresh (the
 * row reads "sorting…" until the answer moves it). Says so in a toast; a
 * refusal (sorting off, nothing to sort) says why.
 */
function useResortThread(): (threadId: string) => void {
  const fetchEndpoint = useFetchEndpoint();
  const toast = useToast();
  return (threadId) => {
    fetchEndpoint(resortMailThread, {}, { body: { threadId } }).then(
      () =>
        toast({
          type: "mail-resort",
          title: "Sorting again",
          description: "",
          category: "confirmations",
          replaces: "mail-resort",
        }),
      (err: unknown) =>
        toast({
          type: "mail-resort-failed",
          title: "Mail could not sort that again",
          description: err instanceof Error ? err.message : String(err),
          category: "other",
          variant: "error",
        }),
    );
  };
}

/** How each op reads in a toast, for `n` threads. */
function sentence(op: MailThreadOp, n: number): string {
  const many = n > 1;
  switch (op.kind) {
    case "archive":
      return many ? `${n} marked done` : "Marked done";
    case "move-to-inbox":
      return many ? `${n} moved to Inbox` : "Moved to Inbox";
    case "trash":
      return many ? `${n} moved to Trash` : "Moved to Trash";
    case "spam":
      return many ? `${n} reported as spam` : "Reported as spam";
    case "not-spam":
      return many ? `${n} moved to Inbox` : "Not spam: moved to Inbox";
    case "read":
      return op.unread
        ? many
          ? `${n} marked as unread`
          : "Marked as unread"
        : many
          ? `${n} marked as read`
          : "Marked as read";
    case "labels":
      return many ? `Labels changed on ${n}` : "Labels changed";
  }
}

/**
 * Triage, as the Mail list and reader call it: `run(target, op)` draws the op
 * at once on every read of `mail.threads` (the row leaves each view it no
 * longer belongs in — `writeRows`, the same reducer the server writes),
 * sends it, and raises a toast with Undo — the inverse ops the server
 * answered, each thread as the cache held it before. A failed send says so;
 * nothing reverts silently.
 */
export function useMailActions(): {
  run: (target: MailOpTarget, op: MailThreadOp, opts?: RunOptions) => void;
  mark: (id: string, mark: MailMark, on: boolean) => void;
} {
  const fetchEndpoint = useFetchEndpoint();
  const toast = useToast();
  // One apply takes 1,000 threads at most: more (a list scrolled far) go
  // in batches, answered as one.
  const applyIds = async (
    ids: readonly string[],
    op: MailThreadOp,
  ): Promise<MailOpApplied> => {
    const out: MailOpApplied = { undo: [], locked: [] };
    for (let i = 0; i < ids.length; i += APPLY_BATCH_MAX) {
      const r = await fetchEndpoint(
        applyMailThreadOp,
        {},
        { body: { ids: ids.slice(i, i + APPLY_BATCH_MAX), op } },
      );
      out.undo.push(...r.undo);
      out.locked.push(...r.locked);
    }
    return out;
  };
  const send = (ids: readonly string[], op: MailThreadOp) =>
    writeRows(mailThreads, {
      ids,
      columns: mailOpColumns(op),
      apply: (row) => applyMailOp(row, op),
      send: () => applyIds(ids, op),
    });
  const failed = (err: unknown) =>
    toast({
      type: "mail-op-failed",
      title: "Mail could not save that",
      description: err instanceof Error ? err.message : String(err),
      category: "other",
      variant: "error",
    });
  const run = (
    target: MailOpTarget,
    op: MailThreadOp,
    opts: RunOptions = {},
  ) => {
    const ids = targetIds(target);
    if (ids.length === 0) return;
    const sent = send(ids, op);
    sent.catch(failed);
    if (opts.toast === false) return;
    report(sent, op, ids.length, opts.lockedKept ?? 0);
  };
  /** The op's toast (with Undo), said again once the server names locked threads. */
  const report = (
    sent: Promise<MailOpApplied>,
    op: MailThreadOp,
    n: number,
    lockedKept: number,
  ) => {
    const say = (taken: number, kept: number) =>
      toast({
        type: "mail-op",
        title:
          taken === 0
            ? kept > 1
              ? `${kept} locked: none marked done`
              : "Locked: not marked done"
            : sentence(op, taken) + (kept > 0 ? ` · ${kept} locked kept` : ""),
        description: "",
        category: "confirmations",
        replaces: "mail-op",
        ...(taken === 0
          ? {}
          : {
              liveAction: {
                label: "Undo",
                onClick: () => {
                  // The undo is the server's answer: wait for it if it is not in yet.
                  sent.then(
                    ({ undo }) => {
                      for (const u of undo) send(u.ids, u.op).catch(failed);
                    },
                    () => {},
                  );
                },
              },
            }),
      });
    say(n, lockedKept);
    // The server leaves a locked thread out of a Done whatever sent it (the
    // selection bar's ids carry no lock): said once it answers which.
    sent.then(
      ({ locked }) => {
        if (locked.length > 0)
          say(n - locked.length, lockedKept + locked.length);
      },
      () => {},
    );
  };
  /** Sets or clears one thread's lock or pin: drawn at once, then stored. */
  const mark = (id: string, mark: MailMark, on: boolean) => {
    writeRows(mailThreads, {
      ids: [id],
      columns: [mark],
      apply: (row) => ({ ...row, [mark]: on }),
      send: () =>
        fetchEndpoint(setMailPin, {}, { body: { threadId: id, mark, on } }),
    }).catch(failed);
  };
  return { run, mark };
}

/** Threads one apply call takes at most (`applyMailThreadOp`'s bound). */
const APPLY_BATCH_MAX = 1_000;

/**
 * What an op acts on: one thread, the threads the user ticked, or the rows a
 * day or an open bundle draws. There is no arm for "a bundle" or "a view":
 * nothing here can name a conversation the user was not shown.
 */
export type MailOpTarget =
  | { readonly thread: Pick<MailThreadRow, "id"> }
  | { readonly ticked: ReadonlySet<string> }
  | { readonly drawn: DrawnRows<MailThreadRow> };

function targetIds(target: MailOpTarget): readonly string[] {
  if ("thread" in target) return [target.thread.id];
  if ("ticked" in target) return [...target.ticked];
  return target.drawn.rows.map((t) => t.id);
}

/** How `run` reports an op. */
interface RunOptions {
  /** `false`: no toast (opening a thread marks it read). */
  toast?: boolean;
  /** Locked threads a Done all left out, said in its toast. */
  lockedKept?: number;
}

/** A Done all: its target marked Done, with Undo ("12 marked done · 2 locked kept"). */
export function useDoneAll(): (target: DoneAllTarget) => void {
  const { run } = useMailActions();
  return ({ drawn, lockedKept }) =>
    run({ drawn }, { kind: "archive" }, { lockedKept });
}

/** What a Done all will do, in words: exactly the conversations shown. */
export function doneAllTooltip({ drawn }: DoneAllTarget): string {
  const n = drawn.rows.length;
  return `Done all: the ${n === 1 ? "conversation" : `${n} conversations`} shown`;
}

/** A day section's Done all (the prototype's, in the section header), with Undo. */
export function SectionDoneAll({
  target,
}: {
  target: DoneAllTarget;
}): ReactNode {
  const doneAll = useDoneAll();
  return (
    <Button
      variant="ghost"
      tooltip={doneAllTooltip(target)}
      onClick={() => doneAll(target)}
    >
      <Icon icon={doneAllIcon} />
      Done all
    </Button>
  );
}

/**
 * "Open in Gmail": the thread in its provider's own web app, in a new browser
 * tab — absent while the account status is not known yet or not connected,
 * and for a provider with no web app (the local demo mailbox); a failed
 * status read is the health report's Email row to say. Drawn inside the ⋯
 * menu, so the status is read only while the menu is open.
 */
function OpenInProviderItem({ thread }: { thread: string }): ReactNode {
  return foldResource(useLive(mailAccountStatus), {
    loading: () => null,
    error: () => null,
    ready: (status) =>
      status.kind === "account" ? (
        <OpenInProviderLink
          providerId={status.providerId}
          address={status.address}
          thread={threadIdKind.parse(thread)}
        />
      ) : null,
  });
}

function OpenInProviderLink({
  providerId,
  address,
  thread,
}: {
  providerId: string;
  address: string;
  thread: ThreadId;
}): ReactNode {
  const web = useThreadWebUrl(providerId, thread, address);
  if (web === null) return null;
  return <NewTabMenuItem href={web.url}>Open in {web.label}</NewTabMenuItem>;
}

/** The icon of a thread's primary action. */
function primaryIcon(op: ReturnType<typeof primaryMailAction>) {
  if (op.label === "Restore") return restoreIcon;
  if (op.op === "not-spam") return notSpamIcon;
  if (op.op === "archive") return doneIcon;
  return inboxIcon;
}

/**
 * A thread's own actions, as the row's hover cluster and the reader's bar
 * draw them: Lock / Unlock (the Inbox), Label, ⋯ — Mark as read / unread (the
 * reader), Pin / Unpin (the Inbox), Sort again (a sorted or failed thread),
 * Open in Gmail (the provider's web app, when it has one), Delete (not in the trash) — and the
 * primary action — Done in the inbox, Restore in the trash, Not spam in
 * spam, Move to Inbox elsewhere: an icon on a row, a labelled button ending
 * the reader's bar (the prototype's). A locked thread's Done is off.
 */
export function ThreadActions({
  row,
  place = "row",
  onLeave,
}: {
  row: MailActionRow;
  /** Where they are drawn: a row's hover cluster, or the reader's bar. */
  place?: "row" | "reader";
  /**
   * Run as an action moves the thread away, before the op is drawn (the
   * reader opens the next thread of the list, else closes).
   */
  onLeave?: () => void;
}): ReactNode {
  const { run, mark } = useMailActions();
  const resort = useResortThread();
  const primary = primaryMailAction(row.mailboxes);
  // Sorted or given up on: one to ask again (null: nothing to sort, or
  // sorting is off; sorting: already asked).
  const canResort = row.sortState === "sorted" || row.sortState === "failed";
  // Lock and Pin are Inbox marks: only where Done is the thread's action.
  const inInbox = primary.op === "archive";
  const pinned = row.pinned === true;
  const locked = inInbox && row.locked === true;
  const leave = (op: MailThreadOp) => {
    // Leave first: the reader steps on over the list as it was drawn.
    onLeave?.();
    run({ thread: row }, op);
  };
  const primaryTooltip = locked
    ? `Locked: unlock it to mark it ${primary.label.toLowerCase()}`
    : undefined;
  return (
    <Line className="gap-2xs">
      {inInbox ? (
        <IconButton
          icon={lockIcon}
          label={locked ? "Unlock" : "Lock"}
          tooltip={locked ? "Unlock: Done on again" : "Lock: turn Done off"}
          active={locked}
          onClick={() => mark(row.id, "locked", !locked)}
        />
      ) : null}
      <LabelPicker target={{ thread: row }} selected={row.mailboxes} />
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<IconButton icon={moreIcon} label="More actions" />}
        />
        <DropdownMenuContent align="end">
          {place === "reader" ? (
            <DropdownMenuItem
              onClick={() =>
                run(
                  { thread: row },
                  { kind: "read", unread: !row.unread },
                  { toast: false },
                )
              }
            >
              <Icon icon={row.unread ? readIcon : unreadIcon} />
              {row.unread ? "Mark as read" : "Mark as unread"}
            </DropdownMenuItem>
          ) : null}
          {inInbox ? (
            <DropdownMenuItem onClick={() => mark(row.id, "pinned", !pinned)}>
              <Icon icon={pinIcon} active={pinned} />
              {pinned ? "Unpin" : "Pin: keep out of its bundle"}
            </DropdownMenuItem>
          ) : null}
          {canResort ? (
            <DropdownMenuItem onClick={() => resort(row.id)}>
              <Icon icon={resortIcon} />
              Sort again
            </DropdownMenuItem>
          ) : null}
          <OpenInProviderItem thread={row.id} />
          {inMailTrash(row.mailboxes) ? null : (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onClick={() => leave({ kind: "trash" })}
              >
                <Icon icon={deleteIcon} />
                Delete
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {place === "reader" ? (
        <Button
          variant="outline"
          disabled={locked}
          {...(primaryTooltip === undefined ? {} : { tooltip: primaryTooltip })}
          onClick={() => leave({ kind: primary.op })}
        >
          <Icon icon={primaryIcon(primary)} />
          {primary.label}
        </Button>
      ) : (
        <IconButton
          icon={primaryIcon(primary)}
          label={primary.label}
          disabled={locked}
          {...(primaryTooltip === undefined ? {} : { tooltip: primaryTooltip })}
          onClick={() => leave({ kind: primary.op })}
        />
      )}
    </Line>
  );
}

/**
 * The selection bar's actions over the checked threads (`ticked`): Done, Label,
 * Mark as read, Delete — Restore in the trash — then the selection cleared.
 */
export function BulkThreadActions({
  ticked,
  inTrash,
  clear,
}: {
  ticked: ReadonlySet<string>;
  /** The view is the trash: Restore in place of Delete. */
  inTrash: boolean;
  clear: () => void;
}): ReactNode {
  const { run } = useMailActions();
  const act = (op: MailThreadOp) => {
    run({ ticked }, op);
    clear();
  };
  return (
    <Line className="gap-2xs">
      <IconButton
        icon={doneIcon}
        label="Done"
        onClick={() => act({ kind: "archive" })}
      />
      <LabelPicker target={{ ticked }} />
      <IconButton
        icon={readIcon}
        label="Mark as read"
        onClick={() => run({ ticked }, { kind: "read", unread: false })}
      />
      {inTrash ? (
        <IconButton
          icon={restoreIcon}
          label="Restore"
          onClick={() => act({ kind: "move-to-inbox" })}
        />
      ) : (
        <IconButton
          icon={deleteIcon}
          label="Delete"
          onClick={() => act({ kind: "trash" })}
        />
      )}
    </Line>
  );
}

/**
 * Label: the shared tag picker (`tag-tree/picker`) over the account's labels
 * (`useMailLabelSource`) — search, a typed `/` path made, the tree with its
 * ＋ / ⋯ / double-click rename / drag-to-nest — a pick toggling the label on
 * the threads: removed when they have it, else added. It stays open across
 * picks, so one visit sets several labels.
 *
 * On one thread `selected` is its labels, live. On a selection (no
 * `selected`) a pick adds the label to all, is ✓ from then on, and a second
 * pick takes it off all again.
 */
export function LabelPicker({
  target,
  selected,
}: {
  target: Exclude<MailOpTarget, { drawn: unknown }>;
  /**
   * The thread's labels (it is one thread, read live), or absent for a
   * selection, whose labels the picker tracks itself.
   */
  selected?: readonly string[];
}): ReactNode {
  const source = useMailLabelSource();
  const { run } = useMailActions();
  // A selection: what this picker added, so it reads ✓ and toggles back.
  const [added, setAdded] = useState<readonly string[]>([]);
  const has = selected ?? added;
  return (
    <TagPickerPopover
      source={source}
      noun="label"
      selected={has}
      closeOnPick={false}
      onPick={(id) => {
        if (id === null) return;
        const on = has.includes(id);
        run(
          target,
          on
            ? { kind: "labels", add: [], remove: [id] }
            : { kind: "labels", add: [id], remove: [] },
          { toast: false },
        );
        if (selected === undefined) {
          setAdded((prev) =>
            on ? prev.filter((x) => x !== id) : [...prev, id],
          );
        }
      }}
      trigger={<IconButton icon={labelIcon} label="Label" />}
    />
  );
}
