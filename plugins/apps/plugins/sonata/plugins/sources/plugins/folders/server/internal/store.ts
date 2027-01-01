import { eq, inArray, or, sql } from "drizzle-orm";
import { db } from "@plugins/database/server";
import { _refusedFiles, _songFileExt, songFile } from "./tables";

/** A song and the watched-folder file it mirrors. */
export interface SongFileRow {
  songId: string;
  sourcePath: string;
  sourceMissing: boolean;
}

const columns = {
  songId: _songFileExt.songId,
  sourcePath: _songFileExt.sourcePath,
  sourceMissing: _songFileExt.sourceMissing,
};

/** What the import and the reconcile read and write, over the database. */
export const songFileStore = {
  /** The song imported from a path, or null. */
  async byPath(sourcePath: string): Promise<SongFileRow | null> {
    const [row] = await db
      .select(columns)
      .from(_songFileExt)
      .where(eq(_songFileExt.sourcePath, sourcePath))
      .limit(1);
    return row ?? null;
  },
  /** The file a song mirrors, or null for a song of no folder. */
  async ofSong(songId: string): Promise<SongFileRow | null> {
    const [row] = await db
      .select(columns)
      .from(_songFileExt)
      .where(eq(_songFileExt.songId, songId))
      .limit(1);
    return row ?? null;
  },
  /** Every song imported from a folder. */
  async all(): Promise<SongFileRow[]> {
    return db.select(columns).from(_songFileExt);
  },
  /** The song mirrors the file at `sourcePath`, which is there. */
  async link(songId: string, sourcePath: string): Promise<void> {
    await songFile.upsert(songId, { sourcePath, sourceMissing: false });
  },
  async markMissing(songId: string): Promise<void> {
    await songFile.update(songId, { sourceMissing: true });
  },
  /**
   * Record a file no song can be made of. The same refusal again changes
   * nothing, so a dismissed one stays dismissed.
   */
  async refuse(refusal: {
    path: string;
    reason: string;
    contentHash: string;
  }): Promise<void> {
    const values = { ...refusal, dismissed: false, refusedAt: new Date() };
    await db
      .insert(_refusedFiles)
      .values(values)
      .onConflictDoUpdate({
        target: _refusedFiles.path,
        set: values,
        setWhere: or(
          sql`${_refusedFiles.contentHash} <> excluded.content_hash`,
          sql`${_refusedFiles.reason} <> excluded.reason`,
        ),
      });
  },
  async refusedPaths(): Promise<string[]> {
    const rows = await db
      .select({ path: _refusedFiles.path })
      .from(_refusedFiles);
    return rows.map((r) => r.path);
  },
  /** Forget refusals: the files were imported, or are gone. */
  async clearRefusals(paths: readonly string[]): Promise<void> {
    if (paths.length === 0) return;
    await db
      .delete(_refusedFiles)
      .where(inArray(_refusedFiles.path, [...paths]));
  },
};
