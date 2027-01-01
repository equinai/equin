import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type Ref,
  type ReactNode,
} from "react";
import {
  isTagUnder,
  isUnsortedTagId,
  parseTagPath,
  resolveTagPath,
  tagPath,
  tagPathLabel,
  type TagNode,
} from "@plugins/tag-tree/plugins/engine/core";
import { Rank } from "@plugins/primitives/plugins/rank/core";
import type { ExpandChange } from "@plugins/primitives/plugins/tree/core";
import {
  TreeDropZones,
  TreeProvider,
  TreeRowChrome,
  useTreeModel,
  useTreeRow,
} from "@plugins/primitives/plugins/tree/web";
import { RankReorderDndContext } from "@plugins/primitives/plugins/rank-reorder/web";
import {
  FocusGroup,
  useFocusField,
  useFocusStop,
} from "@plugins/primitives/plugins/dom/plugins/focus-group/web";
import { focusElement } from "@plugins/primitives/plugins/dom/plugins/scroll-reveal/web";
import { SearchInput } from "@plugins/primitives/plugins/search/web";
import { transient } from "@plugins/primitives/plugins/kept-state/core";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { Line } from "@plugins/primitives/plugins/css/plugins/line/web";
import { Center } from "@plugins/primitives/plugins/css/plugins/center/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import {
  cn,
  Separator,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import { TagMark } from "./tag-mark";
import { fireWrite } from "../internal/surfaced";
import {
  TAG_TREE_ABILITIES,
  type TagPickerAbilities,
  type TagPickerOptions,
  type TagPickerRow,
  type TagPickerWrites,
} from "../internal/types";
import { TagNameInput, type TagNameNote } from "./tag-name-input";
import {
  applyCreate,
  applyRename,
  planNameEntry,
} from "../internal/name-entry";
import { TagRowMenu } from "./tag-row-menu";
import { IconButton } from "@plugins/primitives/plugins/icon-button/web";

const addIcon = symbol("add");
const checkIcon = symbol("check");
const removeIcon = symbol("remove");
const excludeIcon = symbol("block");

export interface TagPickerPanelProps<
  Row extends TagPickerRow = TagPickerRow,
> extends TagPickerOptions<Row> {
  /** The tree's rows (any order: the panel walks `parentId` / `rank`). */
  tags: readonly Row[];
  /**
   * The backend's writes. Absent: the tree is read-only — it picks, and
   * offers no ＋, ⋯, rename, drag, create or "New tag" (a cell editor over a
   * field's options).
   */
  writes?: TagPickerWrites;
  /** What the backend can do (default {@link TAG_TREE_ABILITIES}: a declared tree). */
  abilities?: TagPickerAbilities;
  /** What the tree adds at the foot of a row's ⋯ menu (its own extras, read-only). */
  rowMenuExtra?: (tag: Row) => ReactNode;
}

/** How a picked row is marked (`TagPickerOptions.indicator`). */
type Indicator = NonNullable<TagPickerOptions["indicator"]>;

/** A name field's placeholder: "Tag name", "Sub-label name". */
function nameHint(noun: string, nested: boolean): string {
  return nested
    ? `Sub-${noun} name`
    : `${noun.charAt(0).toUpperCase()}${noun.slice(1)} name`;
}

/** How one row is marked: picked, negated, holding either, or none. */
type Mark = "picked" | "negated" | "partial" | "off";

/** The id of the inline row a new tag is typed into. */
const DRAFT_ID = "\u0000draft";

/**
 * The focus keys of the action rows (No tag, Create, New tag): stops of the
 * panel's group beside the search results, which are keyed by tag id — so
 * spelled as no backend's id can be.
 */
const ACTION_KEY = {
  none: "\u0000none",
  create: "\u0000create",
  new: "\u0000new",
} as const;

/** A tree line the panel paints: a tag adapted to the tree primitive's row. */
interface PickerRow<Row extends TagPickerRow> {
  id: string;
  parentId: string | null;
  rank: Rank;
  expanded: boolean;
  /** The tag, or null for the draft row. */
  tag: Row | null;
  /** Shown, but not pickable (an excluded tag holding a pickable one). */
  dimmed: boolean;
}

/**
 * The tag picker, pure: props in, callbacks out. An empty query shows the
 * foldable tree (drag a row to reorder or nest it, hover for ＋ and ⋯,
 * double-click to rename); a query lists every tag whose path contains it and
 * offers to create the typed path. No instructional text — the mockup's.
 */
export function TagPickerPanel<Row extends TagPickerRow>({
  tags,
  writes,
  abilities = TAG_TREE_ABILITIES,
  search = true,
  fadeEmpty = true,
  noun = "tag",
  selected,
  negated = NONE,
  indicator = "check",
  defaultExpanded = "all",
  autoFocus = true,
  pickCreated = true,
  canDelete,
  rowMenuExtra,
  exclude,
  counts,
  countsOf = "rolled-up",
  marks = "nested",
  offerNone = false,
  onPick,
  onNegate,
}: TagPickerPanelProps<Row>) {
  const [query, setQuery] = useState("");
  // The set holds the folded tags: none at first, or every tag below the
  // roots (`defaultExpanded: "roots"`).
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() =>
    defaultExpanded === "all"
      ? new Set()
      : new Set(tags.filter((t) => t.parentId !== null).map((t) => t.id)),
  );
  const markOf = useMarks(tags, selected, negated);
  /** The inline new-tag row: under which parent (null = a root). */
  const [draftParent, setDraftParent] = useState<string | null | undefined>(
    undefined,
  );
  const [renamingId, setRenamingId] = useState<string | null>(null);

  // The tags a write may name: the derived Unsorted rows are picked, never edited.
  const stored = useMemo(
    () => tags.filter((t) => !isUnsortedTagId(t.id)),
    [tags],
  );
  const visible = useMemo(() => visibleTags(tags, exclude), [tags, exclude]);
  const needle = search ? query.trim() : "";
  const searching = parseTagPath(needle).length > 0;

  const openDraft = useCallback((parentId: string | null) => {
    setQuery("");
    setRenamingId(null);
    setDraftParent(parentId);
    if (parentId !== null) {
      setCollapsed((s) => {
        const next = new Set(s);
        next.delete(parentId);
        return next;
      });
    }
  }, []);

  // A typed name is a path, as Gmail writes a nested label: "yy / xxx"
  // names the tag "xxx" under "yy" (made if missing) — planned once, read by
  // the field as it is typed (what would be refused, where it lands) and by
  // the commit.
  const planName = useCallback(
    (text: string, renaming: Row | null, parentId: string | null) =>
      planNameEntry(text, { tags: stored, renaming, parentId, noun }),
    [stored, noun],
  );
  const noteName = useCallback(
    (
      text: string,
      renaming: Row | null,
      parentId: string | null,
    ): TagNameNote => {
      const entry = planName(text, renaming, parentId);
      return entry.kind === "invalid"
        ? { error: entry.reason, hint: null }
        : { error: null, hint: entry.kind === "ok" ? entry.hint : null };
    },
    [planName],
  );

  const commitDraft = useCallback(
    (name: string) => {
      const parentId = draftParent ?? null;
      setDraftParent(undefined);
      if (writes === undefined) return;
      const entry = planName(name, null, parentId);
      if (entry.kind !== "ok") return;
      fireWrite(applyCreate(entry, writes));
    },
    [draftParent, writes, planName],
  );

  const commitRename = useCallback(
    (id: string, name: string) => {
      setRenamingId(null);
      const tag = stored.find((t) => t.id === id);
      if (!tag || writes === undefined) return;
      const entry = planName(name, tag, tag.parentId);
      if (entry.kind !== "ok") return;
      fireWrite(applyRename(tag, entry, writes));
    },
    [stored, writes, planName],
  );

  const createPath = useCallback(
    async (segments: readonly string[]) => {
      if (writes === undefined) return;
      const { id } = await writes.createPath(segments);
      if (pickCreated) onPick(id);
    },
    [writes, onPick, pickCreated],
  );

  // Where focus goes once a new tag's draft row is committed or dropped by a
  // key (the row itself unmounts): its parent's row, else "New tag".
  const rootRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLDivElement>(null);
  const draftReturn = useCallback((parentId: string | null) => {
    const target =
      parentId === null
        ? footerRef.current
        : (rootRef.current?.querySelector<HTMLElement>(
            `[data-tree-id="${CSS.escape(parentId)}"]`,
          ) ?? null);
    if (target !== null) focusElement(target, { reveal: true });
  }, []);

  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter" || !searching) return;
    e.preventDefault();
    const segments = parseTagPath(needle);
    const exact = findByPath(segments, tags);
    if (exact === undefined) {
      if (writes) fireWrite(createPath(segments));
    } else if (visible.pickable.has(exact.id)) onPick(exact.id);
  };

  return (
    // One walk for the whole panel: ↓ from the search field enters it, and
    // No tag, the tree (a group of its own, joined), the search results,
    // Create and New tag follow in page order; ↑ from the top returns to the
    // field. Arrows only move focus; Enter / Space pick.
    <FocusGroup>
      {/* `data-tag-picker`: the panel's identity on the DOM (e2e scripts find
        its rows as `[data-tag-picker] [data-tree-id]`). */}
      <Stack direction="col" gap="none" data-tag-picker ref={rootRef}>
        {/* The panel declares NO inset: its host owns it (the popover's `xs`
          rail, the Places sidebar column's `sm` one), so the search, the tree
          and the footer share the host's one edge by doing nothing. */}
        {search ? (
          <>
            <PanelSearch
              autoFocus={autoFocus}
              value={query}
              placeholder={writes ? "Search or create…" : "Search…"}
              label={writes ? `Search or create a ${noun}` : `Search ${noun}s`}
              onChange={setQuery}
              onKeyDown={onSearchKey}
            />
            {/* Hairlines spanning the host's region, whatever rail it is on; the
          search field keeps its own room above and below (`menu-field`). */}
            <Separator bleed />
          </>
        ) : null}
        <Stack direction="col" gap="none">
          {searching ? (
            <SearchResults
              query={needle}
              tags={tags}
              pickable={visible.pickable}
              markOf={markOf}
              indicator={indicator}
              counts={counts}
              flatMarks={marks === "flat"}
              onPick={onPick}
              onCreate={writes ? createPath : undefined}
            />
          ) : (
            <>
              {offerNone && selected.length > 0 ? (
                <NoTagRow onPick={() => onPick(null)} />
              ) : null}
              <TagTreeBody
                tags={tags}
                visible={visible}
                collapsed={collapsed}
                setCollapsed={setCollapsed}
                draftParent={draftParent}
                renamingId={renamingId}
                markOf={markOf}
                indicator={indicator}
                counts={counts}
                countsOf={countsOf}
                flatMarks={marks === "flat"}
                fadeEmpty={fadeEmpty}
                noun={noun}
                writes={writes}
                abilities={abilities}
                canDelete={canDelete}
                rowMenuExtra={rowMenuExtra}
                onPick={onPick}
                onNegate={onNegate}
                onAddChild={openDraft}
                onRename={setRenamingId}
                noteName={noteName}
                onCommitDraft={commitDraft}
                onCommitRename={commitRename}
                draftReturn={draftReturn}
              />
            </>
          )}
        </Stack>
        {searching || writes === undefined ? null : (
          <>
            {/* No "New tag" in an icon rail: a rail lists places. */}
            <Separator bleed />
            <FooterRow
              noun={noun}
              rowRef={footerRef}
              onClick={() => openDraft(null)}
            />
          </>
        )}
      </Stack>
    </FocusGroup>
  );
}

/**
 * The panel's search field, the head of its walk: ↓ enters the rows (the
 * focus group's field), Enter is the panel's own (pick or create the typed
 * path).
 */
function PanelSearch({
  autoFocus,
  value,
  placeholder,
  label,
  onChange,
  onKeyDown,
}: {
  autoFocus: boolean;
  value: string;
  placeholder: string;
  label: string;
  onChange(value: string): void;
  onKeyDown(e: KeyboardEvent<HTMLInputElement>): void;
}) {
  const { ref: fieldRef, onKeyDown: fieldKeyDown } = useFocusField();
  return (
    <SearchInput
      appearance="menu"
      ref={fieldRef}
      autoFocus={autoFocus}
      keep={transient(
        "picker query: one panel per popover, many in a pane — a pane-scoped view key would carry one picker's query into another",
      )}
      value={value}
      placeholder={placeholder}
      aria-label={label}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        onKeyDown(e);
        fieldKeyDown(e);
      }}
    />
  );
}

// ── Marks ─────────────────────────────────────────────────────────────────

const NONE: readonly string[] = [];

/**
 * Each tag's mark: picked, negated, else partial while a picked or negated
 * tag sits under it (derived — every ancestor of one).
 */
function useMarks(
  tags: readonly TagNode[],
  selected: readonly string[],
  negated: readonly string[],
): (tagId: string) => Mark {
  return useMemo(() => {
    const picked = new Set(selected);
    const neg = new Set(negated);
    const partial = new Set<string>();
    for (const id of [...selected, ...negated]) {
      for (const ancestor of tagPath(id, tags).slice(0, -1)) {
        partial.add(ancestor.id);
      }
    }
    return (id: string) =>
      picked.has(id)
        ? "picked"
        : neg.has(id)
          ? "negated"
          : partial.has(id)
            ? "partial"
            : "off";
  }, [tags, selected, negated]);
}

// ── Visibility ────────────────────────────────────────────────────────────

interface Visible {
  /** Every tag shown in the tree (pickable or dimmed). */
  shown: ReadonlySet<string>;
  /** The shown tags a click picks. */
  pickable: ReadonlySet<string>;
}

/** Pickable = not excluded; an excluded tag stays (dimmed) only above a pickable one. */
function visibleTags<Row extends TagPickerRow>(
  tags: readonly Row[],
  exclude: ((tag: Row) => boolean) | undefined,
): Visible {
  const pickable = new Set(tags.filter((t) => !exclude?.(t)).map((t) => t.id));
  const shown = new Set(pickable);
  for (const id of pickable) {
    for (const ancestor of tagPath(id, tags)) shown.add(ancestor.id);
  }
  return { shown, pickable };
}

/** The tag whose whole path is `segments` (case-insensitive), if any. */
function findByPath<Row extends TagPickerRow>(
  segments: readonly string[],
  tags: readonly Row[],
): Row | undefined {
  const resolved = resolveTagPath(segments, tags);
  const leaf = resolved.at(-1)?.tagId;
  return leaf === null || leaf === undefined
    ? undefined
    : tags.find((t) => t.id === leaf);
}

// ── The tree (empty query) ─────────────────────────────────────────────────

interface TagTreeBodyProps<Row extends TagPickerRow> {
  tags: readonly Row[];
  visible: Visible;
  collapsed: ReadonlySet<string>;
  setCollapsed: (
    update: (prev: ReadonlySet<string>) => ReadonlySet<string>,
  ) => void;
  draftParent: string | null | undefined;
  renamingId: string | null;
  markOf: (tagId: string) => Mark;
  indicator: Indicator;
  counts: ReadonlyMap<string, number> | undefined;
  countsOf: "rolled-up" | "own";
  flatMarks: boolean;
  fadeEmpty: boolean;
  noun: string;
  writes: TagPickerWrites | undefined;
  abilities: TagPickerAbilities;
  canDelete: ((tag: Row) => boolean) | undefined;
  rowMenuExtra: ((tag: Row) => ReactNode) | undefined;
  onPick(tagId: string): void;
  onNegate: ((tagId: string) => void) | undefined;
  onAddChild(parentId: string): void;
  onRename(id: string): void;
  noteName(
    text: string,
    renaming: Row | null,
    parentId: string | null,
  ): TagNameNote;
  onCommitDraft(name: string): void;
  onCommitRename(id: string, name: string): void;
  /** Focus where a key-committed draft row leaves it (it unmounts). */
  draftReturn(parentId: string | null): void;
}

function TagTreeBody<Row extends TagPickerRow>({
  tags,
  visible,
  collapsed,
  setCollapsed,
  draftParent,
  renamingId,
  markOf,
  indicator,
  counts,
  countsOf,
  flatMarks,
  fadeEmpty,
  noun,
  writes,
  abilities,
  canDelete,
  rowMenuExtra,
  onPick,
  onNegate,
  onAddChild,
  onRename,
  noteName,
  onCommitDraft,
  onCommitRename,
  draftReturn,
}: TagTreeBodyProps<Row>) {
  const rows = useMemo(() => {
    const out: PickerRow<Row>[] = tags
      .filter((t) => visible.shown.has(t.id))
      .map((t) => ({
        id: t.id,
        parentId: t.parentId,
        rank: Rank.from(t.rank),
        expanded: !collapsed.has(t.id),
        tag: t,
        dimmed: !visible.pickable.has(t.id),
      }));
    if (draftParent !== undefined) {
      // Last among its siblings — where the server appends the new tag.
      const last = tags
        .filter((t) => t.parentId === draftParent && !isUnsortedTagId(t.id))
        .reduce<string | null>(
          (max, t) => (max === null || t.rank > max ? t.rank : max),
          null,
        );
      out.push({
        id: DRAFT_ID,
        parentId: draftParent,
        rank: Rank.between(last === null ? null : Rank.from(last), null),
        expanded: false,
        tag: null,
        dimmed: false,
      });
    }
    return out;
  }, [tags, visible, collapsed, draftParent]);

  const countOf = shownCounts(tags, counts, countsOf, collapsed);

  const applyExpanded = useCallback(
    (changes: readonly ExpandChange[]) =>
      setCollapsed((prev) => {
        const next = new Set(prev);
        for (const c of changes) {
          if (c.expanded) next.delete(c.id);
          else next.add(c.id);
        }
        return next;
      }),
    [setCollapsed],
  );

  const pick = useCallback(
    (id: string) => {
      if (visible.pickable.has(id)) onPick(id);
    },
    [visible, onPick],
  );

  const model = useTreeModel<PickerRow<Row>>({
    rows,
    onSelect: pick,
    setExpanded: applyExpanded,
    onMove: writes ? (id, dest) => fireWrite(writes.move(id, dest)) : undefined,
    onOpen: writes
      ? (id) => {
          if (!isUnsortedTagId(id)) onRename(id);
        }
      : undefined,
    // A dimmed row only folds: it is there to reach what is under it.
    expandOnActivate: (row) => row.dimmed,
    revealSelected: false,
    canCreate: false,
    dragOverlay: (row) => row.tag?.name ?? "",
    // A picker: an arrow only moves focus, Enter / Space pick (a dimmed row
    // folds); rename is double-click, F2 and the ⋯ menu.
    selectionFollowsFocus: false,
  });

  return (
    <RankReorderDndContext
      onDragEnd={model.onDragEnd}
      dragOverlay={model.dragChip}
    >
      {(activeId) => (
        <TreeProvider
          model={model}
          line={(line) =>
            line.kind !== "node" ? null : line.node.tag === null ? (
              <DraftRow
                id={line.node.id}
                depth={line.depth}
                noun={noun}
                note={(text) => noteName(text, null, line.node.parentId)}
                onCommit={onCommitDraft}
                returnFocus={() => draftReturn(line.node.parentId)}
              />
            ) : (
              <TagTreeRow
                node={line.node}
                tag={line.node.tag}
                depth={line.depth}
                tags={tags}
                activeId={activeId}
                mark={markOf(line.node.id)}
                indicator={indicator}
                flatMark={flatMarks}
                renaming={renamingId === line.node.id}
                count={countOf(line.node.id)}
                showCount={counts !== undefined}
                fadeEmpty={fadeEmpty}
                noun={noun}
                writes={isUnsortedTagId(line.node.id) ? undefined : writes}
                abilities={abilities}
                deletable={canDelete?.(line.node.tag) ?? true}
                menuExtra={rowMenuExtra?.(line.node.tag)}
                // A dimmed row is not pickable, so not excludable either.
                onNegate={line.node.dimmed ? undefined : onNegate}
                onAddChild={onAddChild}
                onRename={onRename}
                noteName={noteName}
                onCommitRename={onCommitRename}
              />
            )
          }
        />
      )}
    </RankReorderDndContext>
  );
}

/**
 * The count each row shows: `counts` as given (rolled up), or — own counts —
 * a folded tag's subtree total, what the fold hides.
 */
function shownCounts(
  tags: readonly TagPickerRow[],
  counts: ReadonlyMap<string, number> | undefined,
  countsOf: "rolled-up" | "own",
  collapsed: ReadonlySet<string>,
): (id: string) => number | undefined {
  if (counts === undefined) return () => undefined;
  if (countsOf === "rolled-up") return (id) => counts.get(id);
  const kids = new Map<string, string[]>();
  for (const t of tags) {
    if (t.parentId === null) continue;
    kids.set(t.parentId, [...(kids.get(t.parentId) ?? []), t.id]);
  }
  const subtree = (id: string): number =>
    (kids.get(id) ?? []).reduce((n, k) => n + subtree(k), counts.get(id) ?? 0);
  return (id) =>
    collapsed.has(id) && kids.has(id) ? subtree(id) : counts.get(id);
}

function TagTreeRow<Row extends TagPickerRow>({
  node,
  tag,
  depth,
  tags,
  activeId,
  mark,
  indicator,
  flatMark,
  renaming,
  count,
  showCount,
  fadeEmpty,
  noun,
  writes,
  abilities,
  deletable,
  menuExtra,
  onNegate,
  onAddChild,
  onRename,
  noteName,
  onCommitRename,
}: {
  node: Parameters<typeof useTreeRow<PickerRow<Row>>>[0];
  tag: Row;
  depth: number;
  tags: readonly Row[];
  activeId: string | null;
  mark: Mark;
  indicator: Indicator;
  flatMark: boolean;
  renaming: boolean;
  count: number | undefined;
  showCount: boolean;
  fadeEmpty: boolean;
  noun: string;
  writes: TagPickerWrites | undefined;
  abilities: TagPickerAbilities;
  deletable: boolean;
  menuExtra: ReactNode;
  onNegate: ((tagId: string) => void) | undefined;
  onAddChild(parentId: string): void;
  onRename(id: string): void;
  noteName(
    text: string,
    renaming: Row | null,
    parentId: string | null,
  ): TagNameNote;
  onCommitRename(id: string, name: string): void;
}) {
  const controls = useTreeRow(node);
  // A drag never lands on itself or under itself: no indicator there.
  // Nor on a derived Unsorted row: it holds no tag and keeps no position.
  const derived = isUnsortedTagId(tag.id);
  const droppable =
    !derived &&
    activeId !== null &&
    activeId !== tag.id &&
    !isTagUnder(tag.id, activeId, tags);
  // On the two refs alone, not `controls`: its identity follows the row's
  // tab stop, and the row's element must not be detached on a focus move.
  const { childRef, dragSource } = controls;
  const dragRef = dragSource.ref;
  const rowEl = useRef<HTMLDivElement | null>(null);
  const rowRef = useCallback(
    (el: HTMLDivElement | null) => {
      rowEl.current = el;
      if (derived) return;
      childRef(el);
      dragRef(el);
    },
    [childRef, dragRef, derived],
  );
  const draggable = !renaming && writes !== undefined;
  const selected = mark === "picked";
  return (
    <TreeRowChrome
      rowId={tag.id}
      stop={controls.stop}
      depth={depth}
      hasChildren={controls.hasChildren}
      isOpen={controls.isOpen}
      selected={selected}
      onToggle={controls.toggleExpanded}
      onSelect={renaming ? undefined : controls.select}
      onOpen={renaming ? undefined : controls.open}
      rowRef={rowRef}
      dragAttributes={draggable ? controls.dragSource.attributes : undefined}
      dragListeners={draggable ? controls.dragSource.listeners : undefined}
      className={cn(
        controls.isDragging && "opacity-40",
        node.dimmed && "text-muted-foreground",
        droppable && controls.isOverChild && "ring-1 ring-primary ring-inset",
      )}
      // A zero count is no count (the name fades instead, `fadeEmpty`).
      count={showCount && !renaming && count ? count : undefined}
      trailing={
        indicator === "check" && selected && !renaming ? <Check /> : undefined
      }
      actions={
        renaming ||
        (writes === undefined && onNegate === undefined) ? undefined : (
          <>
            {/* A filter's exclusion, first: the action a filter reaches for
                most, beside the edits. */}
            {onNegate === undefined ? null : (
              <IconButton
                icon={excludeIcon}
                label={
                  mark === "negated"
                    ? `Stop excluding ${tag.name}`
                    : `Exclude ${tag.name}`
                }
                onClick={() => onNegate(tag.id)}
              />
            )}
            {writes === undefined ? null : (
              <>
                <IconButton
                  icon={addIcon}
                  label={`Add sub-${noun}`}
                  onClick={() => onAddChild(tag.id)}
                />
                <TagRowMenu
                  tag={tag}
                  tags={tags}
                  writes={writes}
                  abilities={abilities}
                  noun={noun}
                  deletable={deletable}
                  extra={menuExtra}
                  onRename={() => onRename(tag.id)}
                  onAddChild={() => onAddChild(tag.id)}
                />
              </>
            )}
          </>
        )
      }
    >
      {/* Before / after zones only where siblings keep a manual order: else a
          drop only nests (onto the row), and siblings stay in the rows' order. */}
      {droppable && abilities.reorder ? (
        <TreeDropZones
          beforeRef={controls.beforeRef}
          afterRef={controls.afterRef}
          isOverBefore={controls.isOverBefore}
          isOverAfter={controls.isOverAfter}
        />
      ) : null}
      {indicator === "checkbox" ? <MarkBox mark={mark} /> : null}
      <TagMark tag={tag} tags={tags} flat={flatMark} />
      {/* In an icon rail (`rail:`, a narrow sidebar) the row is its mark: the
          name leaves the layout (still the row's accessible name), the count
          and the check go. */}
      {/* A line, so the name truncates inside it (a bare `Text` is an
          inline leaf, which a `truncate` cannot clip) and never runs over the
          count after it. */}
      <Fill as={Line} className="rail:sr-only">
        {renaming ? (
          <TagNameInput
            initial={tag.name}
            placeholder={nameHint(noun, tag.parentId !== null)}
            note={(text) => noteName(text, tag, tag.parentId)}
            onCommit={(name) => onCommitRename(tag.id, name)}
            // The rename ends on its row, so the keys go on from there.
            returnFocus={() => focusElement(rowEl.current, { reveal: false })}
          />
        ) : (
          <TagName
            name={tag.name}
            mark={mark}
            empty={fadeEmpty && showCount && !count}
            strong={indicator === "none" && selected}
          />
        )}
      </Fill>
    </TreeRowChrome>
  );
}

/** The inline row a new tag is named in: Enter / blur creates it, blank discards it. */
function DraftRow({
  id,
  depth,
  noun,
  note,
  onCommit,
  returnFocus,
}: {
  /** Its line's id: a line of the tree, so a stop of its walk. */
  id: string;
  depth: number;
  noun: string;
  note(text: string): TagNameNote;
  onCommit(name: string): void;
  returnFocus(): void;
}) {
  const stop = useFocusStop(id);
  return (
    <TreeRowChrome stop={stop} depth={depth} hasChildren={false} isOpen={false}>
      <TagDot />
      <Fill>
        <TagNameInput
          initial=""
          placeholder={nameHint(noun, depth > 0)}
          note={note}
          onCommit={onCommit}
          returnFocus={returnFocus}
        />
      </Fill>
    </TreeRowChrome>
  );
}

// ── Search results (a query) ──────────────────────────────────────────────

function SearchResults<Row extends TagPickerRow>({
  query,
  tags,
  pickable,
  markOf,
  indicator,
  counts,
  flatMarks,
  onPick,
  onCreate,
}: {
  query: string;
  tags: readonly Row[];
  pickable: ReadonlySet<string>;
  markOf: (tagId: string) => Mark;
  indicator: Indicator;
  counts: ReadonlyMap<string, number> | undefined;
  flatMarks: boolean;
  onPick(tagId: string): void;
  /** Create the typed path; absent on a read-only panel (no Create row). */
  onCreate: ((segments: readonly string[]) => Promise<void>) | undefined;
}) {
  // Typed as a path ("app/web") or a bare name ("web"): matched against each
  // tag's full path spelled the same way, the last segment highlighted.
  const segments = parseTagPath(query);
  const needle = segments.join(" / ").toLowerCase();
  const lower = (segments.at(-1) ?? "").toLowerCase();
  const matches = tags
    .filter((t) => pickable.has(t.id))
    .map((t) => ({ tag: t, path: tagPathLabel(t.id, tags) }))
    .filter((m) => m.path.toLowerCase().includes(needle))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const exact = findByPath(segments, tags);
  const resolved = resolveTagPath(segments, tags);
  return (
    <>
      {matches.map(({ tag }) => (
        <SearchResultRow
          key={tag.id}
          tag={tag}
          tags={tags}
          mark={markOf(tag.id)}
          indicator={indicator}
          count={counts === undefined ? undefined : (counts.get(tag.id) ?? 0)}
          flatMarks={flatMarks}
          highlight={lower}
          onPick={onPick}
        />
      ))}
      {exact === undefined && onCreate !== undefined ? (
        <ActionRow
          focusKey={ACTION_KEY.create}
          onActivate={() => fireWrite(onCreate(segments))}
        >
          <Icon icon={addIcon} className="size-4 text-muted-foreground" />
          <Fill>
            <Text tone="muted">
              Create{" "}
              {resolved.map((s, i) => (
                <span key={i}>
                  {i > 0 ? (
                    <span className="text-faint-foreground"> / </span>
                  ) : null}
                  {s.tagId === null ? (
                    <b className="font-medium text-strong-foreground">
                      {s.name}
                    </b>
                  ) : (
                    <span>{s.name}</span>
                  )}
                </span>
              ))}
            </Text>
          </Fill>
        </ActionRow>
      ) : null}
    </>
  );
}

function SearchResultRow<Row extends TagPickerRow>({
  tag,
  tags,
  mark,
  indicator,
  count,
  flatMarks,
  highlight,
  onPick,
}: {
  tag: Row;
  tags: readonly Row[];
  mark: Mark;
  indicator: Indicator;
  /** `undefined`: the panel shows no counts. */
  count: number | undefined;
  flatMarks: boolean;
  highlight: string;
  onPick(tagId: string): void;
}) {
  const stop = useFocusStop(tag.id, { activate: () => onPick(tag.id) });
  return (
    <TreeRowChrome
      rowId={tag.id}
      stop={stop}
      depth={0}
      hasChildren={false}
      isOpen={false}
      selected={mark === "picked"}
      onSelect={() => onPick(tag.id)}
      count={count ? count : undefined}
      trailing={
        indicator === "check" && mark === "picked" ? <Check /> : undefined
      }
    >
      {indicator === "checkbox" ? <MarkBox mark={mark} /> : null}
      <TagMark tag={tag} tags={tags} flat={flatMarks} />
      <Fill>
        <Text>
          <PathLabel tagId={tag.id} tags={tags} highlight={highlight} />
        </Text>
      </Fill>
    </TreeRowChrome>
  );
}

/**
 * A row that does one thing (No tag, Create a / b, New tag): a stop whose
 * click, Enter and Space run `onActivate`.
 */
function ActionRow({
  focusKey,
  onActivate,
  rail,
  rowRef,
  children,
}: {
  focusKey: string;
  onActivate(): void;
  rail?: "none";
  rowRef?: Ref<HTMLDivElement>;
  children: ReactNode;
}) {
  const stop = useFocusStop(focusKey, { activate: onActivate });
  return (
    <TreeRowChrome
      stop={stop}
      depth={0}
      hasChildren={false}
      isOpen={false}
      onSelect={onActivate}
      rail={rail}
      rowRef={rowRef}
    >
      {children}
    </TreeRowChrome>
  );
}

/** `anc / anc / leaf`, ancestors muted, the query's first match in each name marked. */
function PathLabel({
  tagId,
  tags,
  highlight,
}: {
  tagId: string;
  tags: readonly TagPickerRow[];
  highlight: string;
}) {
  const path = tagPath(tagId, tags);
  return (
    <>
      {path.map((t, i) => (
        <span key={t.id}>
          {i > 0 ? <span className="text-faint-foreground"> / </span> : null}
          <span
            className={
              i < path.length - 1 ? "text-muted-foreground" : undefined
            }
          >
            <Highlighted text={t.name} needle={highlight} />
          </span>
        </span>
      ))}
    </>
  );
}

function Highlighted({
  text,
  needle,
}: {
  text: string;
  needle: string;
}): ReactNode {
  const at = needle === "" ? -1 : text.toLowerCase().indexOf(needle);
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <mark className="bg-transparent font-semibold text-primary-text">
        {text.slice(at, at + needle.length)}
      </mark>
      {text.slice(at + needle.length)}
    </>
  );
}

// ── Small rows ────────────────────────────────────────────────────────────

function NoTagRow({ onPick }: { onPick(): void }) {
  return (
    <ActionRow focusKey={ACTION_KEY.none} onActivate={onPick}>
      <TagDot />
      <Fill>
        <Text tone="muted">No tag</Text>
      </Fill>
    </ActionRow>
  );
}

function FooterRow({
  noun,
  rowRef,
  onClick,
}: {
  noun: string;
  rowRef: Ref<HTMLDivElement>;
  onClick(): void;
}) {
  return (
    // A rail lists places to go, never "New tag".
    <ActionRow
      focusKey={ACTION_KEY.new}
      onActivate={onClick}
      rail="none"
      rowRef={rowRef}
    >
      <Icon icon={addIcon} className="size-4 text-muted-foreground" />
      <Fill>
        <Text tone="muted">New {noun}</Text>
      </Fill>
    </ActionRow>
  );
}

/** The dashed ring a tag with no colour wears — "no tag", a tag being named. */
function TagDot() {
  return (
    <span
      aria-hidden
      className="inline-block size-2.5 rounded-full border border-dashed border-muted-foreground"
    />
  );
}

/** A tag's name: struck in the destructive tone when negated, faint when it counts nothing. */
function TagName({
  name,
  mark,
  empty,
  strong = false,
}: {
  name: string;
  mark: Mark;
  empty: boolean;
  /** The open row of a navigation tree (`indicator="none"`): its name in the label role's strong weight. */
  strong?: boolean;
}) {
  if (mark === "negated") {
    return (
      <Text tone="destructive" className="truncate line-through" title={name}>
        {name}
      </Text>
    );
  }
  // One line, cut with an ellipsis: a narrow host (a sidebar) never wraps a row.
  return (
    <Text
      tone={empty ? "faint" : "default"}
      className={cn("truncate", strong && "font-label-strong")}
      title={name}
    >
      {name}
    </Text>
  );
}

/** The leading box of a `checkbox` picker: ✓ picked, − negated, a primary − when a tag under it is either. */
function MarkBox({ mark }: { mark: Mark }) {
  return (
    <Center
      as="span"
      aria-hidden
      data-mark={mark}
      className={cn(
        "size-3.5 rounded-sm border",
        mark === "picked" &&
          "border-primary bg-primary text-primary-foreground",
        mark === "negated" &&
          "border-destructive bg-destructive text-primary-foreground",
        mark === "partial" && "border-primary text-primary-text",
        mark === "off" && "border-border",
      )}
    >
      {mark === "picked" ? (
        <Icon icon={checkIcon} className="size-3" />
      ) : mark === "negated" || mark === "partial" ? (
        <Icon icon={removeIcon} className="size-3" />
      ) : null}
    </Center>
  );
}

function Check() {
  return <Icon icon={checkIcon} className="size-4 text-primary-text" />;
}
