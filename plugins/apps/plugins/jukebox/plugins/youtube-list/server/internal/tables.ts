import { pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { z } from "zod";
import {
  parsedJson,
  parsedText,
} from "@plugins/database/plugins/sql-column/server";
import { YoutubeListSchema } from "../../core";

// A load-order leaf (drizzle-kit's sync loader evaluates it).

export const YoutubeListStatusSchema = z.enum(["reading", "read", "failed"]);

/**
 * Every YouTube playlist read to save its videos as songs, one row per list.
 * A new read of the same list overwrites it. Read through
 * `jukebox.youtube-list`.
 */
export const _jukeboxYoutubeLists = pgTable("jukebox_youtube_lists", {
  listId: text("list_id").primaryKey(),
  status: parsedText("status", YoutubeListStatusSchema).notNull(),
  /** The last answer; kept while the next read runs. Null before any. */
  list: parsedJson("list", YoutubeListSchema.nullable()),
  /** Why the last read failed; null unless `status` is `failed`. */
  error: text("error"),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
});
