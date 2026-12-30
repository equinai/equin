import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db } from "@plugins/database/server";
import { executeRows } from "@plugins/database/plugins/sql-rows/core";
import { serveValue } from "@plugins/network/plugins/live/server";
import { filterSql } from "@plugins/network/plugins/live/plugins/filter/server";
import { decodeFilter } from "@plugins/network/plugins/live/plugins/filter/core";
import {
  DEAD_VIDEO_STATUSES,
  jukeboxArtistIdKind,
  jukeboxSongIdKind,
  jukeboxTagIdKind,
  jukeboxLibraryShape,
  jukeboxPlaylist,
  PLAYLIST_MAX,
  RECENTLY_SAVED_COUNT,
  savedViewFilter,
  jukeboxSongs,
  TAG_COVERS_MAX,
  type LibraryShape,
  type Playlist,
  type PlaylistQuery,
} from "../../core";
import { _jukeboxSongListens } from "./song-listens";
import {
  _jukeboxArtists,
  _jukeboxSongs,
  _jukeboxTags,
  _jukeboxVideos,
} from "./tables";

// The library's shape and its playlists: hand-written SQL over the whole
// library (a few thousand songs), each read declaring every table it reads,
// so any write to one recomputes it.

const READS = {
  tables: [_jukeboxSongs, _jukeboxArtists, _jukeboxTags, _jukeboxVideos],
} as const;

/** A song's video plays: it has one, and no source said it is dead. */
export const PLAYABLE = sql.raw(
  `s.youtube_id IS NOT NULL AND (v.status IS NULL OR v.status NOT IN (${DEAD_VIDEO_STATUSES.map((s) => `'${s}'`).join(", ")}))`,
);

/** Every (tag, ancestor-or-self) pair of the tree — how a tag reaches its subtree. */
export const TAG_ANCESTRY = sql`tag_anc(tag_id, anc_id) AS (
    SELECT id, id FROM jukebox_tags
    UNION ALL
    SELECT ta.tag_id, t.parent_id FROM tag_anc ta
      JOIN jukebox_tags t ON t.id = ta.anc_id
     WHERE t.parent_id IS NOT NULL
  )`;

const ShapeTagRow = z.object({
  id: jukeboxTagIdKind.schema,
  songs: z.number().int(),
  artists: z.number().int(),
  covers: z.array(z.string()).nullable(),
});

const ShapeArtistRow = z.object({
  id: jukeboxArtistIdKind.schema,
  songs: z.number().int(),
  inbox: z.number().int(),
  tags: z.array(
    z.object({ id: jukeboxTagIdKind.schema, songs: z.number().int() }),
  ),
  cover: z.string().nullable(),
});

/** When the `RECENTLY_SAVED_COUNT`th latest save was saved; null while there are fewer. */
async function loadRecentSince(): Promise<string | null> {
  const rows = await executeRows(db, {
    query: sql`SELECT to_json(added_at) #>> '{}' AS at FROM jukebox_songs
       ORDER BY added_at DESC, id
       OFFSET ${RECENTLY_SAVED_COUNT - 1} LIMIT 1`,
    row: z.object({ at: z.string() }),
  });
  const at = rows[0]?.at;
  return at === undefined ? null : new Date(at).toISOString();
}

async function loadLibraryShape(): Promise<LibraryShape> {
  const tags = await executeRows(db, {
    query: sql`WITH RECURSIVE ${TAG_ANCESTRY},
      song_tag AS (
        SELECT DISTINCT ta.anc_id AS tag_id, s.id AS song_id, s.artist_id,
               s.added_at, CASE WHEN ${PLAYABLE} THEN s.youtube_id END AS playable
          FROM jukebox_songs s
          LEFT JOIN jukebox_videos v ON v.video_id = s.youtube_id
          CROSS JOIN LATERAL jsonb_array_elements_text(s.tags) AS st(tag_id)
          JOIN tag_anc ta ON ta.tag_id = st.tag_id
      )
      SELECT tag_id AS id,
             count(*)::int AS songs,
             count(DISTINCT artist_id)::int AS artists,
             (array_agg(playable ORDER BY added_at DESC)
                FILTER (WHERE playable IS NOT NULL))[1:${TAG_COVERS_MAX}] AS covers
        FROM song_tag
       GROUP BY tag_id`,
    row: ShapeTagRow,
  });
  const artists = await executeRows(db, {
    query: sql`SELECT a.id,
             count(*)::int AS songs,
             (count(*) FILTER (WHERE s.inbox))::int AS inbox,
             coalesce((SELECT jsonb_agg(jsonb_build_object('id', tc.tag_id, 'songs', tc.songs)
                                        ORDER BY tc.songs DESC, tc.tag_id)
                         FROM (SELECT t.tag_id, count(DISTINCT s2.id)::int AS songs
                                 FROM jukebox_songs s2
                                CROSS JOIN LATERAL jsonb_array_elements_text(s2.tags) AS t(tag_id)
                                WHERE s2.artist_id = a.id
                                GROUP BY t.tag_id) tc), '[]'::jsonb) AS tags,
             (array_agg(s.youtube_id ORDER BY s.added_at DESC)
                FILTER (WHERE ${PLAYABLE}))[1] AS cover
        FROM jukebox_artists a
        JOIN jukebox_songs s ON s.artist_id = a.id
        LEFT JOIN jukebox_videos v ON v.video_id = s.youtube_id
       GROUP BY a.id`,
    row: ShapeArtistRow,
  });
  return {
    // No playable song: no cover (an aggregate over no row is NULL).
    tags: tags.map((t) => ({ ...t, covers: t.covers ?? [] })),
    artists,
    recentSince: await loadRecentSince(),
  };
}

export const jukeboxLibraryShapeServed = serveValue(jukeboxLibraryShape, {
  source: "db",
  reads: {
    ...READS,
    reason:
      "the shape counts every song by tag and artist, a cover drops a song the ledger finds dead",
  },
  loader: loadLibraryShape,
});

// ── Playlists ────────────────────────────────────────────────────────────────

/**
 * The song's genre, spelled exactly as the songs window's `genre` (library-core
 * server/internal/resources.ts): the root among its first tag and that tag's
 * two ancestors — so a genre group's play holds the songs the group shows.
 */
const GENRE = sql`(SELECT CASE WHEN t1.parent_id IS NULL THEN t1.name
                               WHEN t2.parent_id IS NULL THEN t2.name
                               ELSE t3.name END
                     FROM jukebox_tags t1
                     LEFT JOIN jukebox_tags t2 ON t2.id = t1.parent_id
                     LEFT JOIN jukebox_tags t3 ON t3.id = t2.parent_id
                    WHERE t1.id = s.primary_tag_id)`;

/**
 * The songs window's columns as the playlist query spells them — so a saved
 * view's filter (the same one the browser scopes the window by) compiles
 * into the playlist's SQL.
 */
const SONG_COLUMNS = {
  title: sql`s.title`,
  originalTitle: sql`s.original_title`,
  source: sql`s.source`,
  tags: sql`s.tags`,
  inbox: sql`s.inbox`,
  addedAt: sql`s.added_at`,
  addedMonth: sql`s.added_month`,
  youtubeId: sql`s.youtube_id`,
  artist: sql`a.name`,
  genre: GENRE,
  videoStatus: sql`v.status`,
  length: sql`v.length_ms`,
  saves: sql`(SELECT count(*)::int FROM jukebox_songs s2 WHERE s2.youtube_id = s.youtube_id)`,
  playCount: sql`l.plays`,
  skipCount: sql`l.skips`,
  lastPlayedAt: sql`l.last_played_at`,
};

async function scopeWhere(scope: PlaylistQuery["scope"]): Promise<SQL> {
  switch (scope.kind) {
    case "all":
      return sql`true`;
    case "artist":
      return sql`s.artist_id = ${scope.artistId}`;
    case "tag":
      return sql`EXISTS (SELECT 1 FROM jsonb_array_elements_text(s.tags) AS st(tag_id)
                   JOIN tag_anc ta ON ta.tag_id = st.tag_id
                  WHERE ta.anc_id = ${scope.tagId})`;
    case "inbox":
      return sql`s.inbox`;
    case "view": {
      const filter = savedViewFilter(scope.viewId, {
        now: Date.now(),
        recentSince: scope.viewId === "recent" ? await loadRecentSince() : null,
      });
      return (
        filterSql(filter, SONG_COLUMNS, jukeboxSongs.filterable) ?? sql`true`
      );
    }
  }
}

function groupWhere(group: PlaylistQuery["group"]): SQL {
  if (group === undefined) return sql`true`;
  if (group.by === "addedAt") {
    return sql`s.added_at >= ${group.from}::timestamptz AND s.added_at < ${group.to}::timestamptz`;
  }
  const column =
    group.by === "artist"
      ? sql`a.name`
      : group.by === "genre"
        ? GENRE
        : sql`s.source`;
  return group.value === null
    ? sql`${column} IS NULL`
    : sql`${column} = ${group.value}`;
}

/** What the song view narrows the scope by (its filter and search), compiled as the window compiles it. */
function viewWhere(where: PlaylistQuery["where"]): SQL {
  if (where === undefined) return sql`true`;
  const filter = decodeFilter(where, jukeboxSongs.filterable);
  return filterSql(filter, SONG_COLUMNS, jukeboxSongs.filterable) ?? sql`true`;
}

/**
 * The song view's order, as the songs window reads it: each key NULLS LAST
 * both ways, then the song's id — the window's tiebreaker — so "play from
 * this row on" follows the rows as shown. Absent: the window's default order.
 */
function orderBy(order: PlaylistQuery["orderBy"]): SQL {
  const keys =
    order ??
    jukeboxSongs.window.window.defaultOrderBy.map(([field, direction]) => ({
      field,
      direction,
    }));
  return sql.join(
    [
      ...keys.map(({ field, direction }) => {
        const column = SONG_COLUMNS[field];
        return direction === "asc"
          ? sql`${column} ASC NULLS LAST`
          : sql`${column} DESC NULLS LAST`;
      }),
      sql`s.id ASC`,
    ],
    sql`, `,
  );
}

const PlaylistRow = z.object({
  id: jukeboxSongIdKind.schema,
  title: z.string(),
  artist: z.string().nullable(),
  youtube_id: z.string(),
  year_saved: z.number().int(),
  total: z.number().int(),
});

async function loadPlaylist(query: PlaylistQuery): Promise<Playlist> {
  const rows = await executeRows(db, {
    query: sql`WITH RECURSIVE ${TAG_ANCESTRY}
      SELECT s.id, s.title, a.name AS artist, s.youtube_id,
             EXTRACT(YEAR FROM s.added_at AT TIME ZONE 'UTC')::int AS year_saved,
             (count(*) OVER ())::int AS total
        FROM jukebox_songs s
        LEFT JOIN jukebox_artists a ON a.id = s.artist_id
        LEFT JOIN jukebox_videos v ON v.video_id = s.youtube_id
        LEFT JOIN jukebox_song_listens l ON l.song_id = s.id
       WHERE ${PLAYABLE}
         AND ${await scopeWhere(query.scope)}
         AND ${groupWhere(query.group)}
         AND ${viewWhere(query.where)}
       ORDER BY ${orderBy(query.orderBy)}
       LIMIT ${PLAYLIST_MAX}`,
    row: PlaylistRow,
  });
  return {
    songs: rows.map((r) => ({
      id: r.id,
      title: r.title,
      artist: r.artist,
      youtubeId: r.youtube_id,
      yearSaved: r.year_saved,
    })),
    total: rows[0]?.total ?? 0,
  };
}

export const jukeboxPlaylistServed = serveValue(jukeboxPlaylist, {
  source: "db",
  reads: {
    // The listens rollup too: a view of the most / least played filters and
    // orders by it.
    tables: [...READS.tables, _jukeboxSongListens],
    reason:
      "a playlist is the scope's playable songs: any song, artist, tag, video verdict or listen can move it",
  },
  loader: loadPlaylist,
});
