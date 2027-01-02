import { useMemo, useState, type ReactNode } from "react";
import {
  EndpointError,
  getEndpointErrorMessage,
  useEndpointMutation,
} from "@plugins/infra/plugins/endpoints/web";
import type { FieldsRecord } from "@plugins/fields/core";
import { recordMerges, type MergePath } from "@plugins/config_v2/core";
import {
  Button,
  cn,
  ControlSizeProvider,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import {
  Fill,
  fillClasses,
} from "@plugins/primitives/plugins/css/plugins/fill/web";
import { Grid } from "@plugins/primitives/plugins/css/plugins/grid/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { yieldClass } from "@plugins/primitives/plugins/css/plugins/yield/web";
import { Scroll } from "@plugins/primitives/plugins/css/plugins/scroll/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { RelativeTime } from "@plugins/primitives/plugins/relative-time/web";
import { DeveloperMark } from "@plugins/audience/plugins/developer-mark/web";
import {
  RowFoldColumn,
  type RowFoldTriggerProps,
} from "@plugins/primitives/plugins/virtual-rows/plugins/row-fold/web";
import { useToast } from "@plugins/shell/plugins/notifications/web";
import { defineScriptVar } from "@plugins/primitives/plugins/css/plugins/script-var/web";
import type { PickSide } from "@plugins/config_v2/core";
import {
  acknowledgeAutoMerge,
  placementSummary,
  prepareReviewDiff,
  resolveAutoMergeField,
  reviewColumns,
  reviewDiffRows,
  undoAutoMerge,
  type AutoMergeStateView,
  type ReviewCell,
  type ReviewColumn,
  type ReviewConflict,
  type ReviewRow,
} from "../../core";
import { useAnnounceRefused } from "./undo-refused";
import "./auto-merge-review.css";

/** The diff's column count: the grid's own min-width. */
const amrColumnsVar = defineScriptVar({
  name: "--amr-n",
  reach: "subtree",
  why: "the grid (.amr-grid) is at least this many columns wide",
});

/** A row's nesting depth: the indent of its cells. */
const amrDepthVar = defineScriptVar({
  name: "--amr-d",
  reach: "subtree",
  why: "a row's cells (.amr-c) indent from the depth written on them",
});

// A standard three-way merge: yours, what the merge wrote, the update's —
// and, on demand, the common origin they are each highlighted against.
const COLUMN_LABELS = {
  b: "Common origin",
  y: "Yours",
  r: "Merged — what you use now",
  t: "The update's",
} as const;

/** A pick's side (or `keep`, confirming the merge's pick) as the resolve endpoint's choice. */
type PickChoice = PickSide | "keep";
const CHOICE = {
  yours: "mine",
  theirs: "new-default",
  both: "both",
  keep: "keep",
} as const satisfies Record<PickChoice, string>;
const SIDE_NAMES = {
  yours: "yours",
  theirs: "the update's",
  both: "both",
} as const satisfies Record<PickSide, string>;

const EDITED_SINCE =
  "You changed this field since the merge; a review choice would discard that change.";

/**
 * The developer's review of one config's automatic merge, above its fields in
 * Settings → Config (proto-1797676173-tc3fpv): when it merged and what needs
 * a look, Undo merge and Looks good, then a JSON-aware three-way merge —
 * Yours | Merged | The update's, each highlighted against the common origin,
 * which Show common origin adds as a column (`prepareReviewDiff` /
 * `reviewDiffRows`, core). Every object and list folds; unchanged ones start
 * folded. A conflict (a provisional pick) is its value's own rows under a
 * head saying what it is and which side is in use, with a pick under each
 * column; a value the update dropped says why.
 *
 * Shown for a current merge and one the user edited since (whose edited
 * fields refuse a choice); nothing once undone or superseded.
 */
export function AutoMergeReview({
  storePath,
  scopeId,
  state,
  fields,
}: {
  storePath: string;
  scopeId: string | undefined;
  state: NonNullable<AutoMergeStateView>;
  /** The descriptor's fields: labels, defaults and nesting of the diff. */
  fields: FieldsRecord;
}) {
  const { record, status, editedFields } = state;
  const target = { storePath, ...(scopeId ? { scopeId } : {}) };
  const toast = useToast();
  const announceRefused = useAnnounceRefused();
  const undo = useEndpointMutation(undoAutoMerge, {
    onSuccess: ({ refused }) => announceRefused(refused),
  });
  const ack = useEndpointMutation(acknowledgeAutoMerge);
  // Refusals are answered here, naming the value (the global toast cannot).
  const resolve = useEndpointMutation(resolveAutoMergeField, {
    meta: { suppressError: true },
  });
  const [showOrigin, setShowOrigin] = useState(false);
  const [mode, setMode] = useState<"auto" | "all" | "none">("auto");
  const [opened, setOpened] = useState<Record<string, boolean>>({});

  const prepared = useMemo(
    () => prepareReviewDiff(record, fields),
    [record, fields],
  );
  const cols = reviewColumns(showOrigin);
  const rows = useMemo(
    () =>
      reviewDiffRows(
        prepared,
        cols,
        (id, auto) =>
          opened[id] ??
          (mode === "all" ? true : mode === "none" ? false : auto),
      ),
    [prepared, cols, opened, mode],
  );
  // The open folds the rows were drawn under, keyed by the row that opens
  // each (a fold's first row stays drawn either way): what the row fold
  // reads a toggle from, and every chevron's aria-expanded.
  const openKeys = useMemo(
    () =>
      new Set(
        rows.flatMap((r) =>
          r.kind === "line" && r.toggle?.open ? [r.key] : [],
        ),
      ) as ReadonlySet<string>,
    [rows],
  );
  const toggle = (id: string, open: boolean) =>
    setOpened((o) => ({ ...o, [id]: open }));

  const choose = (
    conflict: ReviewConflict,
    side: PickChoice,
  ): Promise<void> => {
    const path: MergePath = conflict.path;
    return resolve
      .mutateAsync({
        body: {
          ...target,
          recordId: record.id,
          path: [...path],
          choice: CHOICE[side],
        },
      })
      .then(
        () => undefined,
        (err: unknown) => {
          if (!(err instanceof EndpointError)) throw err;
          toast({
            type: "config-auto-merge-review",
            category: "other",
            title: `Review choice on "${path.join(".")}" refused`,
            description: getEndpointErrorMessage(err),
            variant: "error",
          });
        },
      );
  };
  // A field changed since the merge refuses a choice: it would discard that change.
  const editedSince = (conflict: ReviewConflict) =>
    editedFields.includes(conflict.path[0]!);

  const reviewed = record.acknowledgedAt !== undefined;
  const { open, chosen, dropped } = prepared.counts;
  const attnLine = [
    open > 0 &&
      `${open} ${open === 1 ? "place" : "places"} you and the update both changed — pick a version`,
    chosen > 0 && `${chosen} picked`,
    dropped > 0 && `${dropped} of yours dropped`,
  ]
    .filter(Boolean)
    .join(" · ");
  const placement = placementSummary(record.placement);
  // Every merge since the config was last reviewed: the diff and Undo start
  // from before the first of them.
  const merges = recordMerges(record);

  return (
    <Stack gap="sm" className={cn("amr", yieldClass("x"))}>
      <Stack direction="row" gap="md" align="start" wrap>
        <Fill>
          <Text as="div" variant="caption" tone="muted" className="amr-sub">
            <code>{storePath}</code> ·{" "}
            {merges.length > 1 ? (
              <>
                {merges.length} updates merged since your last review, the
                latest{" "}
              </>
            ) : (
              "merged "
            )}
            <RelativeTime date={new Date(record.mergedAt)} />
            {status === "edited" && " · edited since"}
            {attnLine && (
              <>
                {" · "}
                <span className="amr-attn-text">{attnLine}</span>
              </>
            )}{" "}
            <DeveloperMark />
          </Text>
          {merges.length > 1 && (
            <Text as="div" variant="caption" tone="muted">
              {merges.map((m, i) => (
                <span key={m.id}>
                  {i > 0 && " · "}
                  <RelativeTime date={new Date(m.mergedAt)} />
                  {m.decisions.length > 0 &&
                    ` (${m.decisions.length} note${m.decisions.length === 1 ? "" : "s"})`}
                  {m.editedFields.length > 0 &&
                    `, after you changed ${m.editedFields.join(", ")}`}
                </span>
              ))}
            </Text>
          )}
          {placement !== null && (
            <Text as="div" variant="caption" tone="muted">
              {placement}
            </Text>
          )}
        </Fill>
        <Stack direction="row" gap="sm" align="center">
          {reviewed && (
            <Text variant="body" tone="muted">
              Reviewed
            </Text>
          )}
          <Button
            variant="outline"
            loading={undo.isPending}
            disabled={status !== "current"}
            tooltip={
              status === "current"
                ? merges.length > 1
                  ? `Put your file back as you last reviewed it, before these ${merges.length} updates: the config is a conflict again.`
                  : "Put the pre-merge override back: the config is a conflict again."
                : "You changed this config since the merge; Undo would discard that change."
            }
            onClick={() => undo.mutate({ body: { targets: [target] } })}
          >
            Undo merge
          </Button>
          {!reviewed && (
            <Button
              loading={ack.isPending}
              onClick={() =>
                ack.mutate({ body: { ...target, recordId: record.id } })
              }
            >
              Looks good
            </Button>
          )}
        </Stack>
      </Stack>
      <div className="amr-tools">
        <button
          type="button"
          className="amr-tool"
          onClick={() => setShowOrigin((v) => !v)}
        >
          {showOrigin ? "Hide common origin" : "Show common origin"}
        </button>
        <button
          type="button"
          className="amr-tool"
          onClick={() => {
            setMode(mode === "all" ? "none" : "all");
            setOpened({});
          }}
        >
          {mode === "all" ? "Collapse all" : "Expand all"}
        </button>
      </div>
      <div className="amr-diff">
        <Scroll axis="x">
          <div className="amr-grid" style={amrColumnsVar.style(cols.length)}>
            <Columns className="amr-colhead" gutter={<Gutter />}>
              {cols.map((c) => (
                <div key={c.side} className="amr-colh">
                  {COLUMN_LABELS[c.side]}
                </div>
              ))}
            </Columns>
            {rows.length === 0 && (
              <div className="amr-empty">Nothing in your file changed.</div>
            )}
            {/* A column switch re-decides which folds start open (they
                compare the shown columns): a new set of rows, not a fold,
                so it starts a fold of its own. */}
            <RowFoldColumn
              key={String(showOrigin)}
              items={rows}
              getKey={rowKey}
              openKeys={openKeys}
              gap="none"
            >
              {(r, { disclosure }) =>
                r.kind === "conflict" ? (
                  <ConflictHead
                    label={r.label}
                    conflict={r.conflict}
                    cols={cols}
                    depth={r.depth}
                    edited={editedSince(r.conflict)}
                    choose={choose}
                  />
                ) : (
                  <DiffRow
                    row={r}
                    trigger={disclosure(r.key)}
                    toggle={toggle}
                  />
                )
              }
            </RowFoldColumn>
          </div>
        </Scroll>
      </div>
    </Stack>
  );
}

const rowKey = (row: ReviewRow) => row.key;

/** An empty gutter: a head's, which folds nothing. */
const Gutter = () => <div className="amr-gutter" />;

/** One row of the diff: the gutter, then an equal column per side. */
function Columns({
  className,
  gutter,
  children,
}: {
  className: string;
  gutter: ReactNode;
  children: readonly ReactNode[];
}) {
  return (
    <Stack direction="row" gap="none" className={className}>
      {gutter}
      <Grid cols={children.length} gap="none" className={fillClasses("x")}>
        {children}
      </Grid>
    </Stack>
  );
}

const Chevron = () => (
  <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
    <path
      d="M2 3.5 5 6.5 8 3.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/** What a conflict is, by its cause. */
function conflictWhy(conflict: ReviewConflict): string {
  switch (conflict.cause) {
    case "delete-modify":
      return "you changed it, the update removed it";
    case "order":
      return "you and the update both reordered it";
    case "both-changed":
    case "unkeyed-list":
      return "you and the update both changed it";
  }
}

/**
 * The head of a conflict: what it is and where it stands, then under each
 * column that column's pick — the column in use reads "In use".
 */
function ConflictHead({
  label,
  conflict,
  cols,
  depth,
  edited,
  choose,
}: {
  label: string;
  conflict: ReviewConflict;
  cols: readonly ReviewColumn[];
  depth: number;
  edited: boolean;
  choose: (conflict: ReviewConflict, side: PickChoice) => Promise<void>;
}) {
  const removed = conflict.cause === "delete-modify";
  const { inUse, chosen } = conflict;
  const pick = (side: PickSide, text: string) =>
    inUse === side ? (
      chosen ? (
        <span className="amr-inuse">✓ In use</span>
      ) : (
        // The merge's pick, provisional: confirming it keeps it as it is.
        <Button
          variant="ghost"
          className="amr-inuse"
          disabled={edited}
          tooltip={edited ? EDITED_SINCE : "Keep the merge's pick"}
          onClick={() => choose(conflict, "keep")}
        >
          ✓ In use (for now)
        </Button>
      )
    ) : (
      <Button
        variant="outline"
        disabled={edited}
        tooltip={edited ? EDITED_SINCE : undefined}
        onClick={() => choose(conflict, side)}
      >
        {text}
      </Button>
    );
  const cell = (col: ReviewColumn): ReactNode => {
    switch (col.side) {
      case "y":
        return pick("yours", removed ? "Keep it" : "Use mine");
      case "t":
        return pick("theirs", removed ? "Remove it" : "Use the update's");
      case "r":
        return conflict.canBoth ? (
          pick("both", "Use both")
        ) : (
          <span className="amr-clash">
            {removed
              ? "Kept or removed — not both"
              : "Same value changed — not both"}
          </span>
        );
      case "b":
        return null;
    }
  };
  return (
    <div className="amr-conflict" style={amrDepthVar.style(depth)}>
      <div className="amr-chead-t">
        <Text variant="label" strong>
          {label}
        </Text>
        <span className="amr-why">{conflictWhy(conflict)}</span>
        <span className={cn("amr-state", chosen && "is-chosen")}>
          {chosen
            ? `Using ${SIDE_NAMES[inUse]}`
            : `Using ${SIDE_NAMES[inUse]} for now — pick one`}
        </span>
      </div>
      <ControlSizeProvider size="xs">
        <Columns className="amr-chead" gutter={<Gutter />}>
          {cols.map((col) => (
            <div key={col.side} className="amr-cheadc">
              {cell(col)}
            </div>
          ))}
        </Columns>
      </ControlSizeProvider>
    </div>
  );
}

function DiffRow({
  row,
  trigger,
  toggle,
}: {
  row: Extract<ReviewRow, { kind: "line" }>;
  /** The fold's trigger for this row (read only when the row folds). */
  trigger: RowFoldTriggerProps;
  toggle: (id: string, open: boolean) => void;
}) {
  const depth = amrDepthVar.style(row.depth);
  const t = row.toggle;
  return (
    <Columns
      className={cn(
        "amr-row",
        row.text && "is-text",
        row.dropped && "is-attn",
        row.conflictRow && "is-conf",
        row.conflictEnd && "is-confend",
      )}
      gutter={
        <div
          className={cn(
            "amr-gutter amr-g",
            t && "is-tog",
            t && !t.open && "is-closed",
          )}
          onClick={t ? () => toggle(t.id, !t.open) : undefined}
          {...(t ? trigger : {})}
          role={t ? "button" : undefined}
          aria-label={t ? (t.open ? "Collapse" : "Expand") : undefined}
        >
          {t && <Chevron />}
        </div>
      }
    >
      {row.cells.map((c, ci) => (
        <Cell key={ci} cell={c} style={depth} label={row.label} />
      ))}
    </Columns>
  );
}

function Cell({
  cell,
  style,
  label,
}: {
  cell: ReviewCell;
  style: React.CSSProperties;
  label: string | undefined;
}) {
  if (cell.kind === "absent")
    return <div className="amr-c is-absent" style={style} />;
  if (cell.kind === "gap")
    return <div className="amr-c is-gap" style={style} />;
  if (cell.kind === "note")
    return (
      <div className="amr-c is-note" style={style}>
        {cell.text}
      </div>
    );
  return (
    <div className={cn("amr-c", cell.tint && `is-${cell.tint}`)} style={style}>
      {cell.moved && (
        <span
          className="amr-moved"
          title={
            cell.moved.after === null
              ? "Moved: here it comes first"
              : `Moved: here it comes after ${cell.moved.after}`
          }
        >
          ⇅
        </span>
      )}
      {cell.segs.map((s, i) => (
        <span
          key={i}
          title={s.key ? label : undefined}
          className={cn(
            s.key && "amr-k",
            s.hl && `amr-hl-${s.hl}`,
            s.faint && "amr-faint",
          )}
        >
          {s.t}
        </span>
      ))}
    </div>
  );
}
