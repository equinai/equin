import { useMemo, type ReactNode } from "react";
import type { LiveListResult } from "@plugins/network/plugins/live/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Row } from "@plugins/primitives/plugins/css/plugins/row/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import {
  Inset,
  Stack,
} from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Center } from "@plugins/primitives/plugins/css/plugins/center/web";
import { Surface } from "@plugins/primitives/plugins/css/plugins/surface/web";
import { clipClasses } from "@plugins/primitives/plugins/css/plugins/clip/web";
import { rigidClass } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { PinnedFold } from "@plugins/primitives/plugins/collapsible/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import {
  DataViewIdentityGlyph,
  useDataViewRowStop,
  type DataViewFoldByConfig,
  type DataViewFoldGroup,
  type DataViewRowEntry,
} from "@plugins/primitives/plugins/data-view/web";
import {
  dataPart,
  drawnRowsOf,
  foldGroupExpandKey,
  heldRowKeysProps,
  type ListedEntries,
} from "@plugins/primitives/plugins/data-view/core";
import { foldLiftClass, foldLiftStyle } from "./fold-lift";
import { OPEN_ROW_PIN } from "./open-row-top";
import { FOLD_GROUP_ATTR } from "./use-fold-dismiss";
import { EntryMembers, readEntries } from "./entry-members";

const chevronIcon = symbol("chevron-right");
// The value as a view of its own: the view, filtered to it.
const openViewIcon = symbol("filter-list");

/**
 * A fold row (`fold.by`): one value of the fold's field standing for its
 * loaded rows — an ordinary list row, told apart by its value's glyph in the
 * place the rows' leading glyph is (`foldBy.renderLeading`, else the value's
 * identity glyph), its quieter label and its count (the rows it holds — what
 * opening it shows), then the surface's summary (`foldBy.renderSummary`), the newest
 * member's trailing fields (drawn by the list so they sit in the aligned
 * slots) and a chevron. A surface whose rows draw themselves draws the fold
 * row's body too (`foldBy.renderRow`), in its own row layout, so it lines up
 * with them. A press opens it in place onto its members: the group lifts off
 * the list as a card of its own (`fold-lift.ts`), its members beneath the
 * row, a hairline between each. Open while the read can grow, it ends in
 * "Open <value> as a view" when the surface says where that goes. Open, the
 * fold row stays pinned (under its section's header, else the toolbar) while
 * its members scroll under it. The
 * surface's `foldBy.renderActions` are its hover cluster.
 *
 * `framed`: the list draws the card (`frame: "section"`, each entry a piece
 * of its section's card, the open group lifted out of it); else the group
 * draws its own, ghosted while closed.
 */
export function FoldRow({
  entry,
  group,
  open,
  onToggle,
  foldBy,
  trailing,
  size,
  leadForm,
  leadAlign,
  framed,
  query,
  listed,
  renderMember,
  membersRead: read,
  rowKey,
}: {
  entry: DataViewRowEntry<unknown>;
  group: DataViewFoldGroup<unknown>;
  open: boolean;
  onToggle: () => void;
  foldBy: DataViewFoldByConfig<unknown> | undefined;
  trailing: ReactNode;
  size: "sm" | "md";
  /** Where the rows draw their leading glyph: `Row`'s `lead` cell (a list
   *  with selection boxes over its glyphs) or its `icon`. */
  leadForm: "lead" | "icon";
  leadAlign: "center" | "start" | undefined;
  framed: boolean;
  /** What the list's rows are a window of (`rowsQueryOf`): while it holds,
   *  a member leaving the open group folds away (`EntryMembers`). */
  query: string;
  /** What the list draws now: a member moving elsewhere in it is not
   *  leaving. */
  listed: ListedEntries;
  renderMember: (member: DataViewRowEntry<unknown>) => ReactNode;
  /**
   * A headed fold (`FoldByHeadRule`), open: the value's own read
   * (`useMembersRead`, held by the list — the open row stands for it, so
   * it outlives a moment the list's read has no row of the value), paged in
   * the group. Null: closed, or not headed — it opens onto the rows it
   * gathered.
   */
  membersRead: LiveListResult<unknown> | null;
  rowKey: (row: unknown, index: number) => string;
}): ReactNode {
  if (foldBy?.renderRow !== undefined && foldBy.renderSummary !== undefined) {
    throw new Error(
      "data-view fold row: `foldBy.renderRow` draws the whole row — `renderSummary` would never be drawn",
    );
  }
  const openAsView = foldBy?.openAsView;
  // A stop of the DataView's focus group, like every row: Enter / Space
  // open and close it, the arrows walk on into its members.
  const rowStop = useDataViewRowStop(entry.key, onToggle);
  const gathered = entry.children ?? EMPTY_MEMBERS;
  // Open and headed: the value's own read once it answered (the head alone
  // until then). Memoized on the read: `EntryMembers` reads a new member
  // list as a change of members.
  const readMembers = useMemo(
    () => readEntries(read, (row) => rowKey(row, 0)),
    [read, rowKey],
  );
  // Closed, the row stands where its gathered rows are (its head).
  const members = (open ? readMembers : null) ?? gathered;
  const glyph = foldBy?.renderLeading?.(group) ?? (
    <DataViewIdentityGlyph identity={group.identity} />
  );
  const body =
    foldBy?.renderRow !== undefined ? (
      foldBy.renderRow(group, { open })
    ) : (
      <DefaultFoldBody
        group={group}
        open={open}
        summary={foldBy?.renderSummary?.(group)}
        trailing={trailing}
      />
    );
  // What the surface opens the value onto (`foldBy.renderOpen`): a body
  // above its members, or the body alone; `undefined`: the members. Asked
  // closed too, so a row folding away keeps its body (the fold mounts
  // nothing once closed).
  const opensOnto = foldBy?.renderOpen?.(group);
  // The members drawn under it: what its actions may act on.
  const drawn = drawnRowsOf(
    open && opensOnto?.members !== false ? members : EMPTY_MEMBERS,
  );
  const actions = foldBy?.renderActions?.(group, drawn) ?? null;
  const stack = (
    <Stack
      gap="none"
      {...{
        [FOLD_GROUP_ATTR]: foldGroupExpandKey(group.fieldId, group.valueKey),
      }}
      {...dataPart("dv.fold-row-group")}
    >
      {/* Open, the fold row stays pinned — under its section's header, else
        the toolbar — while its members scroll under it, until the group
        scrolls past: the group's own box is its containing block. `active`
        keeps the element (and the row) across open / close. */}
      <PinnedFold
        open={open}
        pin={OPEN_ROW_PIN}
        head={
          <Row
            data-fold-row={group.valueKey}
            // Closed, the fold row is where its first member is drawn: it carries
            // that row's key, so a paged read measuring the rows on screen
            // (`[data-row-key]`) holds the member's page while the fold row shows.
            // Open, the member draws itself (one element per key).
            data-row-key={open ? undefined : (members[0]?.key ?? undefined)}
            // …and every other member's, so the pages of the rows it counts stay
            // held while it shows — not only its newest member's. (Open, the
            // list holds them wherever it is scrolled: `reportFoldedRows`.)
            {...(open ? {} : heldRowKeysProps(memberKeys(members).slice(1)))}
            {...dataPart("dv.fold-row")}
            size={size}
            {...rowStop}
            aria-expanded={open}
            {...(leadForm === "lead"
              ? { lead: <Center as="span">{glyph}</Center>, leadAlign }
              : { icon: glyph })}
            {...(actions === null ? {} : { actions })}
          >
            {body}
          </Row>
        }
      >
        <EntryMembers
          open={open}
          body={opensOnto?.body}
          members={opensOnto?.members === false ? null : members}
          read={read}
          label={group.label}
          size={size}
          query={query}
          listed={listed}
          renderMember={renderMember}
          after={
            openAsView && group.more ? (
              <div className="border-t border-border/60">
                <Inset l="lg">
                  <Row
                    size={size}
                    onClick={() => openAsView(group)}
                    icon={<Icon icon={openViewIcon} aria-hidden />}
                    {...dataPart("dv.fold-row-open")}
                  >
                    <Text variant="caption" className="text-muted-foreground">
                      {`Open ${group.label} as a view`}
                    </Text>
                  </Row>
                </Inset>
              </div>
            ) : null
          }
        />
      </PinnedFold>
    </Stack>
  );
  if (framed) return stack;
  // Unframed: the group is its own card — ghosted at rest (a bare row among
  // rows), lifted while open.
  return (
    <Surface
      level="raised"
      style={foldLiftStyle(open)}
      className={cn(
        // No scroll container of its own: the open row pins to the list's.
        clipClasses({ axis: "both", fill: false, stickyThrough: true }),
        foldLiftClass(open),
        !open && "border-transparent bg-transparent shadow-none",
      )}
    >
      {stack}
    </Surface>
  );
}

/** The fold row's own body (no `foldBy.renderRow`): label, count, summary,
 *  the newest member's trailing fields and a chevron. */
function DefaultFoldBody({
  group,
  open,
  summary,
  trailing,
}: {
  group: DataViewFoldGroup<unknown>;
  open: boolean;
  summary: ReactNode;
  trailing: ReactNode;
}): ReactNode {
  return (
    <>
      <Text
        variant="label"
        className="font-medium text-muted-foreground"
        data-list-body=""
      >
        {group.label}
      </Text>
      <Text
        variant="caption"
        className={cn("tabular-nums text-faint-foreground", rigidClass())}
        aria-label={`${group.count} rows`}
      >
        {group.count}
      </Text>
      {summary != null ? (
        <Text variant="caption" className="text-faint-foreground">
          {summary}
        </Text>
      ) : null}
      <Fill />
      {trailing}
      <Icon
        icon={chevronIcon}
        aria-hidden
        className={cn(
          "text-faint-foreground transition-transform motion-reduce:transition-none",
          open && "rotate-90",
          rigidClass(),
        )}
      />
    </>
  );
}

const EMPTY_MEMBERS: readonly DataViewRowEntry<unknown>[] = [];

/** Every member entry's key, in order, attached rows after their parent. */
export function memberKeys(
  entries: readonly DataViewRowEntry<unknown>[],
): string[] {
  return entries.flatMap((e) => [e.key, ...memberKeys(e.children ?? [])]);
}
