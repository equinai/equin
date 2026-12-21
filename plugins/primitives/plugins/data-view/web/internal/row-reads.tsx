import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  lagMs,
  LiveRowsHost,
  RowReadLagContext,
  useLive,
  type LiveValueListOptions,
  type LiveValueTupleRead,
} from "@plugins/network/plugins/live/web";
import type {
  LiveCollection,
  LivePlainValue,
  LiveValueOrigin,
} from "@plugins/network/plugins/live/core";
import {
  mapResource,
  type ResourceResult,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import {
  recordKeyOf,
  type FieldCollectionRowRead,
  type FieldDef,
  type FieldRowRead,
  type FieldValueRowRead,
} from "../../core";
import type { NearRows } from "./use-visible-row-keys";

// A field's per-row live read (`FieldDef.rowRead`), read by the DataView for
// the rows on screen — never by each row's cell. A `useLive` per row is one
// subscription per row MOUNTED (a windowed list mounts every row a scroll
// passes, and a released tuple lingers for the keep-alive), so a list's
// subscriptions grow with its length and with how far it was scrolled — the
// file explorer's Size column sent 314 `host-fs.peek` subs for one scroll
// through /tmp. Here one list read per field holds exactly the on-screen rows'
// tuples: a row entering the screen adds its tuple, one leaving releases it at
// once (`release: "now"`).

// biome-ignore lint/suspicious/noExplicitAny: a declaration's value type is invariant — erased, as `FieldRowRead` erases it.
type AnyPlainValue = LivePlainValue<any, any, LiveValueOrigin>;

type ParamsOf<V> =
  V extends LivePlainValue<unknown, infer P, LiveValueOrigin> ? P : never;

/**
 * A field's per-row live read — `FieldDef.rowRead` — typed by the value it
 * reads: `params` is the row's tuple of `value` (`null`: the row reads
 * nothing), and `cell` is handed the row's read exactly as
 * `useLive(value, [params])` would type it (its refusal codes, the
 * unavailable arm of a value that needs the computer).
 *
 * ```tsx
 * { id: "size", label: "Size",
 *   rowRead: rowRead({
 *     value: computerDirPeek,
 *     params: (r: EntryRow) => (r.kind === "dir" ? { path: r.path } : null),
 *     cell: (r, peek) => <FolderSize row={r} peek={peek} />,
 *   }) }
 * ```
 */
export function rowRead<Row, V extends AnyPlainValue>(spec: {
  value: V;
  params: (row: Row) => ParamsOf<V> | null;
  cell: (row: Row, read: LiveValueTupleRead<V>) => ReactNode;
}): FieldRowRead<Row>;
/**
 * …or ONE ROW of a collection per row — `id` names it (`null`: the row reads
 * none), and `cell` is handed it as a `ResourceResult` whose data is the row,
 * or `null` when the collection holds no such row — `undefined` while the row
 * is off screen or reads none (no read made for it). The DataView reads every
 * on-screen row's id in one `useLive(collection, { ids })`.
 *
 * ```tsx
 * { id: "parent", label: "Parent",
 *   rowRead: rowRead({
 *     collection: tasks,
 *     id: (t: Task) => t.folderId,
 *     cell: (t, parent) => <ParentLabel parent={parent} />,
 *   }) }
 * ```
 */
export function rowRead<Row, Target, F, S extends string>(spec: {
  collection: LiveCollection<Target, F, S>;
  id: (row: Row) => string | null;
  cell: (
    row: Row,
    read: ResourceResult<Target | null> | undefined,
  ) => ReactNode;
}): FieldRowRead<Row>;
export function rowRead(
  spec:
    | { value: unknown; params: unknown; cell: unknown }
    | { collection: unknown; id: unknown; cell: unknown },
): FieldRowRead<unknown> {
  return "collection" in spec
    ? ({ kind: "row", ...spec } as unknown as FieldCollectionRowRead<unknown>)
    : ({ kind: "value", ...spec } as unknown as FieldValueRowRead<unknown>);
}

/**
 * Field id → that field's reads: each on-screen row's by its key, and the
 * read a row not read is handed (off screen, or `params` `null`).
 */
type RowReads = ReadonlyMap<
  string,
  { byRow: ReadonlyMap<string, unknown>; notRead: unknown }
>;

interface RowReadsValue {
  reads: RowReads;
  rowKey: (row: unknown) => string;
}

const RowReadsContext = createContext<RowReadsValue | null>(null);

/**
 * The fields with the cell of every `rowRead` field drawn from the body's
 * reads ({@link RowReadsHost}) — so every view, whichever way it draws a
 * cell (`FieldCell`, or `field.cell` called directly), draws it the same.
 * Throws on a field declaring `rowRead` beside its own `cell` / `token`.
 */
export function withRowReadCells<TRow>(
  fields: readonly FieldDef<TRow>[],
): FieldDef<TRow>[] {
  if (!fields.some((f) => f.rowRead !== undefined)) return [...fields];
  return fields.map((f) => {
    const read = f.rowRead;
    if (read === undefined) return f;
    if (f.cell !== undefined || f.token !== undefined) {
      throw new Error(
        `data-view: field "${f.id}" declares \`rowRead\` beside its own \`cell\` / \`token\` — a row read's cell is its \`rowRead.cell\``,
      );
    }
    const cell = (row: TRow) => (
      <RowReadCell field={f.id} read={read} row={row} />
    );
    return { ...f, cell, token: cell };
  });
}

/**
 * A `rowRead` field's cell for `row`, drawn from the read its DataView makes
 * for the rows on screen. Drawn only through the field's synthesized `cell`
 * ({@link withRowReadCells}), which only a DataView's views hold — a list's
 * `renderRow` places it through its `cell` (`ListRowState`), never by naming
 * this component — so a row drawn outside its DataView has no way to draw it.
 */
function RowReadCell<TRow>(props: {
  field: string;
  read: FieldRowRead<TRow>;
  row: TRow;
}): ReactNode {
  const { field, read, row } = props;
  const ctx = useContext(RowReadsContext);
  if (ctx === null) {
    throw new Error(
      `data-view: field "${field}"'s row read is drawn outside its DataView — only the DataView that holds the row reads it`,
    );
  }
  const reads = ctx.reads.get(field);
  if (reads === undefined) {
    throw new Error(
      `data-view: field "${field}" declares \`rowRead\` but its DataView read none — the host mounts one read per such field`,
    );
  }
  const key = ctx.rowKey(row);
  return read.cell(
    row,
    reads.byRow.has(key) ? reads.byRow.get(key) : reads.notRead,
  );
}

/**
 * Read every `rowRead` field for the rows on screen, and provide the reads
 * to their cells; and host every live read drawn inside a row
 * (`LiveRowsHost`: a view draws each row under `LiveRowScope`), held while
 * its row is off screen and batched per collection. `onScreen` is the set of
 * row keys the view has on screen (`null`: not measured yet — nothing is
 * read); `onReaders` is called once a live read is drawn in a row (the body
 * measures the rows on screen from then on); `rows` are the view's rows,
 * keyed by `rowKey`.
 */
export function RowReadsHost(props: {
  fields: readonly FieldDef<unknown>[];
  rows: readonly unknown[];
  rowKey: (row: unknown, index: number) => string;
  /** The rows near the screen (`useVisibleRowKeys`' `nearRows`): read
   *  here, so a publish re-renders this host and the rows' scopes, never
   *  the body that draws the rows. */
  onScreen: NearRows;
  onReaders: () => void;
  children: ReactNode;
}): ReactNode {
  const { fields, rows, rowKey, onReaders, children } = props;
  const drawn = useSyncExternalStore(
    props.onScreen.subscribe,
    props.onScreen.get,
    props.onScreen.get,
  );
  // The RECORDS on screen: a row placed in several sections (a multi-valued
  // group-by) is drawn under placement keys, and read — and scoped
  // (`LiveRowScope`, keyed by the record) — once.
  const onScreen = useMemo(() => {
    if (drawn === null) return null;
    let placed = false;
    for (const key of drawn) if (recordKeyOf(key) !== key) placed = true;
    return placed ? new Set([...drawn].map(recordKeyOf)) : drawn;
  }, [drawn]);
  const reading = useMemo(
    () => fields.filter((f) => f.rowRead !== undefined),
    [fields],
  );
  const byKey = useMemo(() => {
    if (reading.length === 0) return null;
    const m = new Map<string, unknown>();
    rows.forEach((row, i) => m.set(rowKey(row, i), row));
    return m;
  }, [reading, rows, rowKey]);
  // The on-screen rows, with their keys — the list each field's read is made
  // over (in the measurement's order: a tuple is kept by identity, so a
  // reordering re-subscribes nothing).
  const visible = useMemo(() => {
    if (byKey === null || onScreen === null) return NO_VISIBLE;
    const out: { key: string; row: unknown }[] = [];
    for (const key of onScreen) {
      if (byKey.has(key)) out.push({ key, row: byKey.get(key) });
    }
    return out;
  }, [byKey, onScreen]);
  const keyOf = useMemo(() => (row: unknown) => rowKey(row, 0), [rowKey]);
  return (
    <LiveRowsHost onScreen={onScreen} onReaders={onReaders}>
      {reading.length === 0 ? (
        children
      ) : (
        <ReadFields
          fields={reading}
          visible={visible}
          reads={NO_READS}
          rowKey={keyOf}
        >
          {children}
        </ReadFields>
      )}
    </LiveRowsHost>
  );
}

/**
 * Read every `rowRead` field of `fields` for each of `rows` — rows a view
 * draws that are not its DataView's own, so its body's read
 * ({@link RowReadsHost}) never sees them: an open list row's members
 * (`ListMembers.fields`), every one of them drawn while it is open — and
 * provide the reads to their cells (the fields' synthesized cells,
 * {@link withRowReadCells}). Inside it, those fields' cells read these rows
 * only. `rows` keeps its identity while the rows are the same.
 */
export function RowReadsFor(props: {
  fields: readonly FieldDef<unknown>[];
  rows: readonly { key: string; row: unknown }[];
  rowKey: (row: unknown) => string;
  children: ReactNode;
}): ReactNode {
  const { fields, rows, rowKey, children } = props;
  const reading = useMemo(
    () => fields.filter((f) => f.rowRead !== undefined),
    [fields],
  );
  if (reading.length === 0) return children;
  return (
    <ReadFields
      fields={reading}
      visible={rows}
      reads={NO_READS}
      rowKey={rowKey}
    >
      {children}
    </ReadFields>
  );
}

const NO_VISIBLE: readonly { key: string; row: unknown }[] = [];
const NO_READS: RowReads = new Map();
const RELEASE_NOW: LiveValueListOptions = { release: "now" };

/** One level per `rowRead` field (a hook call each), then the provider. */
function ReadFields(props: {
  fields: readonly FieldDef<unknown>[];
  visible: readonly { key: string; row: unknown }[];
  reads: RowReads;
  rowKey: (row: unknown) => string;
  children: ReactNode;
}): ReactNode {
  const { fields, visible, reads, rowKey, children } = props;
  const value = useMemo(() => ({ reads, rowKey }), [reads, rowKey]);
  if (fields.length === 0) {
    return (
      <RowReadsContext.Provider value={value}>
        {children}
      </RowReadsContext.Provider>
    );
  }
  const [first, ...rest] = fields;
  return (
    <ReadField field={first!} visible={visible} reads={reads}>
      {(withField) => (
        <ReadFields
          fields={rest}
          visible={visible}
          reads={withField}
          rowKey={rowKey}
        >
          {children}
        </ReadFields>
      )}
    </ReadField>
  );
}

/** Erased: the declaration's value and tuples are typed by `rowRead()`. */
type ErasedListRead = (
  value: AnyPlainValue,
  list: readonly (Record<string, string> | null)[],
  options: LiveValueListOptions,
) => readonly unknown[] | { status: "unavailable" };

/** One field's read, by the kind of read it declares. */
function ReadField(props: {
  field: FieldDef<unknown>;
  visible: readonly { key: string; row: unknown }[];
  reads: RowReads;
  children: (reads: RowReads) => ReactNode;
}): ReactNode {
  const spec = props.field.rowRead!;
  return spec.kind === "value" ? (
    <ReadValueField {...props} spec={spec} />
  ) : (
    <ReadRowField {...props} spec={spec} />
  );
}

/**
 * A value field's read: ONE `useLive` list read over the on-screen rows'
 * tuples (a row reading nothing is left out), released at once as rows leave —
 * handed on added to `reads`, the fields read before it.
 */
function ReadValueField(props: {
  field: FieldDef<unknown>;
  spec: FieldValueRowRead<unknown>;
  visible: readonly { key: string; row: unknown }[];
  reads: RowReads;
  children: (reads: RowReads) => ReactNode;
}): ReactNode {
  const { field, spec, visible, reads: before, children } = props;
  const tuples = useMemo(() => {
    const keys: string[] = [];
    const params: Record<string, string>[] = [];
    for (const { key, row } of visible) {
      const p = spec.params(row);
      if (p === null) continue;
      keys.push(key);
      params.push(p);
    }
    return { keys, params };
  }, [spec, visible]);
  // One trailing `null` entry — a skip, which reads nothing and answers
  // `loading` — is the read a row not read is handed.
  const list = useMemo(() => [...tuples.params, null], [tuples]);
  const results = (useLive as unknown as ErasedListRead)(
    spec.value,
    list,
    RELEASE_NOW,
  );
  // The `row-reads` measurement (network/live's `row-read-lag`): each row's
  // first answer in its visit. One tuple per row here — no whole-set reload.
  const lag = useContext(RowReadLagContext);
  useEffect(() => {
    if (lag === null) return;
    const now = performance.now();
    const rows: [string, number, number | null][] = [];
    tuples.keys.forEach((k, i) => {
      const r = Array.isArray(results) ? results[i] : results;
      if (!answeredRead(r)) return;
      const a = lag.answered(`field:${field.id}`, k, now);
      if (a !== null) rows.push([k, a[0], a[1]]);
    });
    if (rows.length === 0) return;
    lag.log({
      k: "field",
      src: field.id,
      read: "value",
      n: tuples.keys.length,
      rows,
    });
  }, [lag, tuples, results, field.id]);
  const reads = useMemo(() => {
    // A value that needs the computer, under a transport without it: the
    // whole list is that one answer — every row's.
    const at = (i: number) => (Array.isArray(results) ? results[i] : results);
    const byRow = new Map<string, unknown>();
    tuples.keys.forEach((k, i) => byRow.set(k, at(i)));
    return new Map([
      ...before,
      [field.id, { byRow, notRead: at(tuples.keys.length) }],
    ]);
  }, [tuples, results, before, field.id]);
  return children(reads);
}

/**
 * A row field's read: the ids the on-screen rows name, ONE `{ ids }` read of
 * the collection (the set follows the screen: a row leaving drops its id) —
 * each row handed the row its id names (`null`: not in the collection).
 */
function ReadRowField(props: {
  field: FieldDef<unknown>;
  spec: FieldCollectionRowRead<unknown>;
  visible: readonly { key: string; row: unknown }[];
  reads: RowReads;
  children: (reads: RowReads) => ReactNode;
}): ReactNode {
  const { field, spec, visible, reads: before, children } = props;
  const wanted = useMemo(() => {
    const byKey = new Map<string, string>();
    for (const { key, row } of visible) {
      const id = spec.id(row);
      if (id !== null) byKey.set(key, id);
    }
    return { byKey, ids: [...new Set(byKey.values())].sort() };
  }, [spec, visible]);
  const idKey = wanted.ids.join("\n");
  // The `row-reads` measurement: the ids the last `{ ids }` read answered —
  // what the next one (a new set) loads again.
  const answeredIdsRef = useRef<ReadonlySet<string>>(NO_IDS);
  // The read is keyed by its id set (its query never changes under it) and
  // draws NOTHING: it reports its answer here. Wrapping `children` in it
  // remounted the whole view below on every change of the on-screen ids — a
  // scroll — dropping the focused row and every row's state.
  const [reported, setReported] = useState<IdsAnswer | null>(null);
  // The last answer a set's read gave (not loading) — what a row still
  // naming the same id draws while a new set loads.
  const [answered, setAnswered] = useState<IdsAnswer | null>(null);
  const onAnswer = useCallback((a: IdsAnswer) => {
    setReported(a);
    if (a.answered) setAnswered(a);
  }, []);
  const byRow = useMemo(() => {
    if (idKey === "") return NO_ROW_READS;
    const now = reported?.wanted === wanted ? reported : null;
    if (now?.answered === true) return now.byRow;
    const out = new Map<string, unknown>();
    for (const [key, id] of wanted.byKey) {
      if (answered !== null && answered.wanted.byKey.get(key) === id) {
        out.set(key, answered.byRow.get(key));
      } else if (now !== null) {
        out.set(key, now.byRow.get(key));
      }
    }
    return out;
  }, [idKey, reported, answered, wanted]);
  return (
    <>
      {idKey === "" ? null : (
        <IdsRead
          key={idKey}
          field={field.id}
          collection={spec.collection}
          wanted={wanted}
          answeredIdsRef={answeredIdsRef}
          onAnswer={onAnswer}
        />
      )}
      <WithReads before={before} field={field.id} byRow={byRow}>
        {children}
      </WithReads>
    </>
  );
}

/** What an `{ ids }` read answered, for the set it was asked. */
interface IdsAnswer {
  wanted: { byKey: ReadonlyMap<string, string>; ids: readonly string[] };
  byRow: ReadonlyMap<string, unknown>;
  /** The read answered (anything but loading). */
  answered: boolean;
}

type Keyed = { readonly [k: string]: unknown };

/**
 * ONE `{ ids }` read of `collection` (keyed by the set, so its query never
 * changes under it), each wanting row's answer — the row its id names —
 * reported through `onAnswer` before paint. Draws nothing.
 */
function IdsRead(props: {
  field: string;
  collection: LiveCollection<unknown, unknown, string>;
  wanted: { byKey: ReadonlyMap<string, string>; ids: readonly string[] };
  answeredIdsRef: { current: ReadonlySet<string> };
  onAnswer: (answer: IdsAnswer) => void;
}): null {
  const { field, collection, wanted, answeredIdsRef, onAnswer } = props;
  const read = useLive(
    collection as LiveCollection<Keyed, Record<string, never>, string>,
    { ids: wanted.ids },
  ) as ResourceResult<readonly Keyed[]>;
  // The `row-reads` measurement: this set's read, mounted per set — so it
  // loads every id again, answered before or not.
  const lag = useContext(RowReadLagContext);
  const [since] = useState(() => performance.now());
  const doneRef = useRef(false);
  useEffect(() => {
    if (lag === null || doneRef.current || read.status === "loading") return;
    doneRef.current = true;
    const now = performance.now();
    const rows: [string, number, number | null][] = [];
    for (const key of wanted.byKey.keys()) {
      const a = lag.answered(`field:${field}`, key, now);
      if (a !== null) rows.push([key, a[0], a[1]]);
    }
    const before = answeredIdsRef.current;
    lag.log({
      k: "tuple",
      src: `field:${field}`,
      status: read.status,
      n: wanted.ids.length,
      reloaded: wanted.ids.filter((id) => before.has(id)).length,
      ms: lagMs(now - since),
      rows,
    });
    answeredIdsRef.current = new Set(wanted.ids);
  }, [lag, read, wanted, field, since, answeredIdsRef]);
  const idField = collection.id as string;
  const byRow = useMemo(() => {
    const out = new Map<string, unknown>();
    for (const [key, id] of wanted.byKey) {
      out.set(
        key,
        mapResource(
          read,
          (rows) => rows.find((r) => String(r[idField]) === id) ?? null,
        ),
      );
    }
    return out;
  }, [read, wanted, idField]);
  useLayoutEffect(() => {
    onAnswer({ wanted, byRow, answered: read.status !== "loading" });
  }, [onAnswer, wanted, byRow, read.status]);
  return null;
}

/** The reads so far, with this field's added. */
function WithReads(props: {
  before: RowReads;
  field: string;
  byRow: ReadonlyMap<string, unknown>;
  children: (reads: RowReads) => ReactNode;
}): ReactNode {
  const { before, field, byRow, children } = props;
  const reads = useMemo(
    () => new Map([...before, [field, { byRow, notRead: NOT_READ }]]),
    [before, field, byRow],
  );
  return children(reads);
}

const NO_ROW_READS: ReadonlyMap<string, unknown> = new Map();
const NO_IDS: ReadonlySet<string> = new Set();

/** Whether a row read has answered (anything but loading — an error too). */
function answeredRead(r: unknown): boolean {
  return (
    typeof r === "object" &&
    r !== null &&
    "status" in r &&
    (r as { status: unknown }).status !== "loading"
  );
}

/** What a row handed no read gets: none (off screen, or reading nothing). */
const NOT_READ = undefined;
