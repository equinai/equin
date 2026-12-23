import { createContext, useContext, useMemo, type ReactNode } from "react";
import {
  FoldMotion,
  useCollapsible,
} from "@plugins/primitives/plugins/collapsible/web";
import { fillClasses } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { Line } from "@plugins/primitives/plugins/css/plugins/line/web";
import { rigidClass } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import { Scroll } from "@plugins/primitives/plugins/css/plugins/scroll/web";
import { Part } from "@plugins/primitives/plugins/css/plugins/surface-parts/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Theme } from "@plugins/primitives/plugins/css/plugins/theme-boundary/web";
import { subThemeScope } from "@plugins/primitives/plugins/css/plugins/ui-kit/core";
import {
  cn,
  useScrollFade,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import {
  DataView,
  defineDataView,
  defineItemActions,
  fieldOverrides,
  type ItemActionProps,
} from "@plugins/primitives/plugins/data-view/web";
import type {
  DataViewSection,
  HostedToolbar,
  HostedToolbarParts,
} from "@plugins/primitives/plugins/data-view/core";
import { IconButton } from "@plugins/primitives/plugins/icon-button/web";
import type { Activation } from "@plugins/primitives/plugins/link-gesture/core";
import { activationProps } from "@plugins/primitives/plugins/link-gesture/web";
import { useOpenPane } from "@plugins/primitives/plugins/pane/web";
import { formatElapsed } from "@plugins/primitives/plugins/relative-time/web";
import { conversationPane } from "@plugins/conversations/plugins/conversation-view/web";
import { FieldPresentation } from "@plugins/network/plugins/live/web";
import { navIcons } from "@plugins/ui/plugins/icons/core";
import type { OpRow } from "@plugins/debug/plugins/profiling/plugins/op-log/plugins/op-store/core";
import { activityRow, type ActivityRow } from "../../core";
import {
  activityRows,
  othersCount,
  readOwnOp,
  type ActivityInput,
  type OwnOp,
} from "../internal/activity";
import { opStatusTheme } from "../internal/theme";
import { OwnOpHead } from "./own-op";
import { Segments } from "./segments";
import { WithStepsTooltip } from "./steps-tooltip";

// Marker scraped by codegen (data-views.generated.ts). Must live in web/**.
const ACTIVITY_VIEW = defineDataView("conversations.op-status.queue");

/** Per-consumer trailing-action slot for the panel's rows. */
export const OpQueueItemActions = defineItemActions<ActivityRow>();

/** Open a row's conversation; absent for this one's own ops and for what no conversation launched. */
export function OpenConversationAction({ row }: ItemActionProps<ActivityRow>) {
  const openPane = useOpenPane();
  const convId = row.conversationId;
  if (convId === null || row.isSelf) return null;
  return (
    <IconButton
      icon={navIcons.sidePane}
      label="Open conversation"
      {...activationProps(
        openPane.to(conversationPane, { convId }, { mode: "push" }),
        { isolate: true },
      )}
    />
  );
}

// ── cells ───────────────────────────────────────────────────────────────────

/**
 * How the list's fields present: one 32px line per activity — its title, its
 * progress mark, a few words of status, its time — with no column header: each
 * reads by itself.
 */
export const activityRowPresentation = FieldPresentation.Register({
  owner: activityRow,
  fields: {
    title: {
      header: false,
      // A narrow pane takes the room from the status first.
      width: "minmax(6rem,1fr)",
      cell: (title, row) => (
        <WithStepsTooltip steps={row.steps} asleepMs={row.asleep}>
          <span
            className={
              row.isSelf
                ? "font-medium text-foreground"
                : "text-muted-foreground"
            }
          >
            {title}
          </span>
        </WithStepsTooltip>
      ),
    },
    state: {
      header: false,
      width: "max-content",
      cell: (_state, row) => (
        // The one the keyboard opens: a row has a single tooltip up at a time.
        <WithStepsTooltip steps={row.steps} asleepMs={row.asleep} onRowFocus>
          <Segments segments={row.segments} />
        </WithStepsTooltip>
      ),
    },
    status: {
      header: false,
      width: "minmax(3.5rem,8rem)",
      cell: (status, row) => (
        <span
          className={
            row.slow
              ? "op-late"
              : row.state === "waiting"
                ? "text-faint-foreground"
                : "text-muted-foreground"
          }
        >
          {status}
        </span>
      ),
    },
    elapsed: {
      header: false,
      // `59:59` fits the floor; an hour takes what it needs.
      width: "minmax(2.75rem,max-content)",
      align: "end",
      cell: (elapsed) => (
        <span className="tabular-nums text-faint-foreground">
          {formatElapsed(elapsed)}
        </span>
      ),
    },
    // Drawn as the heading bands, never as a column.
    section: { visible: false, groupable: true },
  },
});

const activityOverrides = fieldOverrides(activityRow, {
  state: { filterable: true },
  section: { filterable: true },
});

/** Who runs the background group: the one group no agent asked for. */
function sectionNote(section: DataViewSection<unknown>) {
  return section.key === "background" ? (
    <Text variant="caption" className="text-faint-foreground">
      run by equin itself, not by an agent
    </Text>
  ) : null;
}

// ── the card ────────────────────────────────────────────────────────────────

/**
 * What the card's head shows and how it folds — the half of the panel that is
 * NOT the DataView's. Travels by context because the frame is declared at
 * module scope (a fresh identity each render would remount the card) and
 * renders inside the DataView, below where the panel holds this state.
 */
interface PanelHead {
  own: OwnOp;
  others: number;
  notice: ReactNode;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
}

const PanelHeadContext = createContext<PanelHead | null>(null);

function usePanelHead(): PanelHead {
  const head = useContext(PanelHeadContext);
  if (head === null)
    throw new Error("ActivityCard renders only inside ActivityPanel");
  return head;
}

/**
 * The list takes at most half the window: past that it scrolls under its head,
 * and the transcript and the message box keep their room. A row fading out at
 * the bottom says there is more; at the top the head stands above it.
 */
function ListScroll({ children }: { children: ReactNode }) {
  const { measureRef, onScroll, bottom } = useScrollFade<HTMLElement>();
  return (
    <Scroll
      ref={measureRef}
      onScroll={onScroll}
      data-fade-bottom={bottom ? "" : undefined}
      className="max-h-[50dvh] scroll-edge-fade"
    >
      {children}
    </Scroll>
  );
}

/**
 * The panel's card — the DataView's hosted frame. Its head is the
 * conversation's own op and folds the list: folded, it shows the op's steps
 * and how many others there are; open, the op is a row like the others, and the
 * head carries the list's one options trigger (search, filter, sort), so the
 * controls cost no line of their own.
 */
function ActivityCard({ options, body }: HostedToolbarParts) {
  const { own, others, notice, expanded, onExpandedChange } = usePanelHead();
  const { open, triggerProps, contentProps } = useCollapsible({
    open: expanded,
    onOpenChange: onExpandedChange,
  });
  return (
    <Part.Card layout="fill">
      <Line className="text-foreground hover:bg-soft-row-hover-fill">
        <button {...triggerProps} className={cn(fillClasses("x"), "text-left")}>
          <OwnOpHead own={own} others={others} open={open} />
        </button>
        {notice}
        {/* The list's options trigger is the list's own: it comes and goes
            with the list, on the same fold. */}
        {options !== null && (
          <FoldMotion open={open} className={rigidClass()}>
            <span className="op-own-controls">{options}</span>
          </FoldMotion>
        )}
      </Line>
      <FoldMotion {...contentProps}>
        <ListScroll>{body}</ListScroll>
      </FoldMotion>
    </Part.Card>
  );
}

const CARD_TOOLBAR: HostedToolbar = { kind: "hosted", frame: ActivityCard };

export interface ActivityPanelProps extends ActivityInput {
  /** The conversation's own op: what the head is about. */
  ownOp: OpRow;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  /** What a click on an op's row does; a background job has no op to open. */
  openOp?: (opId: string) => Activation;
  /** What could not be read, beside the head. */
  notice?: ReactNode;
}

/**
 * The panel itself, from the ops and the clock it is given: this conversation's
 * op on top, and every activity on the machine under it in its group. It
 * reads nothing (`OpStatusBanner` does), so an exhibit draws it from fixtures.
 */
export function ActivityPanel({
  ownOp,
  expanded,
  onExpandedChange,
  openOp,
  notice = null,
  ops,
  jobs,
  usual,
  titleBySlug,
  selfSlug,
  clocks,
}: ActivityPanelProps) {
  const rows = useMemo(
    () => activityRows({ ops, jobs, usual, titleBySlug, selfSlug, clocks }),
    [ops, jobs, usual, titleBySlug, selfSlug, clocks],
  );
  const own = useMemo(
    () => readOwnOp(ownOp, { ops, usual, clocks }),
    [ownOp, ops, usual, clocks],
  );
  const head = useMemo<PanelHead>(
    () => ({
      own,
      others: othersCount(rows, ownOp.opId),
      notice,
      expanded,
      onExpandedChange,
    }),
    [own, rows, ownOp.opId, notice, expanded, onExpandedChange],
  );
  return (
    <Theme name={subThemeScope(opStatusTheme)} surface="none">
      <PanelHeadContext.Provider value={head}>
        <DataView<ActivityRow>
          rows={rows}
          collection={activityRow}
          overrides={activityOverrides}
          rowKey={(r) => r.id}
          views={["table"]}
          storageKey={ACTIVITY_VIEW}
          recipe="ledger"
          toolbar={CARD_TOOLBAR}
          selectedRowId={ownOp.opId}
          searchPlaceholder="Search activity"
          searchAccessor={(r) => r.title}
          itemActions={OpQueueItemActions}
          sectionSummary={sectionNote}
          rowActivation={(r) =>
            r.opId === null ? undefined : openOp?.(r.opId)
          }
          viewOptions={{
            table: {
              presentation: "soft",
              header: false,
              rowActionsPlacement: "overlay",
            },
          }}
          emptyState={
            <Text tone="muted">Nothing matches what you searched for.</Text>
          }
        />
      </PanelHeadContext.Provider>
    </Theme>
  );
}
