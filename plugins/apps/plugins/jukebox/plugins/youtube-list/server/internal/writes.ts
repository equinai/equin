import { and, eq, sql } from "drizzle-orm";
import { db } from "@plugins/database/server";
import {
  YOUTUBE_LIST_FRESH_MS,
  YOUTUBE_LIST_STALE_MS,
  type YoutubeList,
} from "../../core";
import { _jukeboxYoutubeLists } from "./tables";

/**
 * Mark a list `reading` (its last answer kept), unless nothing should run:
 * one still reading (started less than `YOUTUBE_LIST_STALE_MS` ago), or —
 * without `refresh` — an answer younger than `YOUTUBE_LIST_FRESH_MS`.
 * Answers whether the caller must start the read's run. One statement, so
 * two opens on the same list start one run.
 */
export async function beginYoutubeListRead(
  listId: string,
  refresh: boolean,
): Promise<"start" | "running" | "fresh"> {
  const now = new Date();
  const staleBefore = new Date(now.getTime() - YOUTUBE_LIST_STALE_MS);
  const freshAfter = new Date(now.getTime() - YOUTUBE_LIST_FRESH_MS);
  const t = _jukeboxYoutubeLists;
  const [claimed] = await db
    .insert(t)
    .values({
      listId,
      status: "reading",
      list: null,
      error: null,
      startedAt: now,
      finishedAt: null,
    })
    .onConflictDoUpdate({
      target: t.listId,
      set: { status: "reading", error: null, startedAt: now },
      setWhere: and(
        sql`NOT (${t.status} = 'reading' AND ${t.startedAt} > ${staleBefore})`,
        refresh
          ? undefined
          : sql`NOT (${t.status} = 'read' AND ${t.finishedAt} > ${freshAfter})`,
      ),
    })
    .returning({ listId: t.listId });
  if (claimed) return "start";
  const [row] = await db
    .select({ status: t.status })
    .from(t)
    .where(eq(t.listId, listId));
  return row?.status === "reading" ? "running" : "fresh";
}

/** The read answered: the list's videos. */
export async function finishYoutubeListRead(
  listId: string,
  list: YoutubeList,
): Promise<void> {
  await db
    .update(_jukeboxYoutubeLists)
    .set({ status: "read", list, error: null, finishedAt: new Date() })
    .where(eq(_jukeboxYoutubeLists.listId, listId));
}

/**
 * The read failed: the last answer stays, the error is shown. Only a list
 * still `reading` moves — a run's end that comes after its answer (or after
 * a newer read's start wrote over it) changes nothing.
 */
export async function failYoutubeListRead(
  listId: string,
  error: string,
): Promise<void> {
  await db
    .update(_jukeboxYoutubeLists)
    .set({ status: "failed", error, finishedAt: new Date() })
    .where(
      and(
        eq(_jukeboxYoutubeLists.listId, listId),
        eq(_jukeboxYoutubeLists.status, "reading"),
      ),
    );
}
