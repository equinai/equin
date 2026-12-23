import type { PianoSessionId, PianoSessionSidecar } from "../../core";

/** A session as the index holds it: its sidecar and where its `.mid` is. */
export interface IndexedSession {
  sidecar: PianoSessionSidecar;
  midPath: string;
}

export interface ReconcileDeps {
  /** Every sidecar on disk, absolute. */
  listSidecars: () => Promise<string[]>;
  readSidecar: (jsonPath: string) => Promise<PianoSessionSidecar>;
  listIndexed: () => Promise<{ id: PianoSessionId; path: string }[]>;
  upsert: (session: IndexedSession) => Promise<void>;
  remove: (ids: PianoSessionId[]) => Promise<void>;
}

export function midPathOf(jsonPath: string): string {
  return jsonPath.replace(/\.json$/, ".mid");
}

/**
 * Bring the index in line with the files: a sidecar whose `.mid` no row names
 * is read and indexed (a session's files never change, so a known one is not
 * read again), and a row whose files are gone is removed.
 */
export async function reconcileWith(deps: ReconcileDeps): Promise<void> {
  const [sidecars, rows] = await Promise.all([
    deps.listSidecars(),
    deps.listIndexed(),
  ]);
  const indexed = new Set(rows.map((r) => r.path));
  const kept = new Set<string>();
  for (const jsonPath of sidecars) {
    const midPath = midPathOf(jsonPath);
    kept.add(midPath);
    if (indexed.has(midPath)) continue;
    const sidecar = await deps.readSidecar(jsonPath);
    // The files moved: the upsert below re-points this session's row.
    kept.add(rows.find((r) => r.id === sidecar.id)?.path ?? midPath);
    await deps.upsert({ sidecar, midPath });
  }
  const gone = rows.filter((r) => !kept.has(r.path)).map((r) => r.id);
  if (gone.length > 0) await deps.remove(gone);
}
