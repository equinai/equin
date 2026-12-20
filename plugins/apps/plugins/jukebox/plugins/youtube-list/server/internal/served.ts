import { eq } from "drizzle-orm";
import { db } from "@plugins/database/server";
import { serveValue } from "@plugins/network/plugins/live/server";
import {
  jukeboxYoutubeList,
  type YoutubeListQuery,
  type YoutubeListState,
} from "../../core";
import { _jukeboxYoutubeLists } from "./tables";

/** The list's state, from its row (none: never read). */
export async function loadYoutubeList({
  listId,
}: YoutubeListQuery): Promise<YoutubeListState> {
  const [row] = await db
    .select()
    .from(_jukeboxYoutubeLists)
    .where(eq(_jukeboxYoutubeLists.listId, listId));
  if (!row) return { kind: "none" };
  switch (row.status) {
    case "reading":
      return { kind: "reading", startedAt: row.startedAt, previous: row.list };
    case "read":
      if (row.list === null || row.finishedAt === null) {
        throw new Error(`youtube list ${row.listId} read without its videos`);
      }
      return { kind: "read", list: row.list, at: row.finishedAt };
    case "failed":
      if (row.error === null || row.finishedAt === null) {
        throw new Error(`youtube list ${row.listId} failed without its error`);
      }
      return { kind: "failed", error: row.error, at: row.finishedAt };
  }
}

/** `jukebox.youtube-list`: re-read whenever a list's row is written. */
export const jukeboxYoutubeListServed = serveValue(jukeboxYoutubeList, {
  source: "db",
  reads: {
    tables: [_jukeboxYoutubeLists],
    reason: "a list's state and videos are its row",
  },
  loader: loadYoutubeList,
});
