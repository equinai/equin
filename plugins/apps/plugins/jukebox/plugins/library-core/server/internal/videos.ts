import { eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { defineJob } from "@plugins/infra/plugins/jobs/server";
import { db, type DbExecutor } from "@plugins/database/server";
import {
  checkOembed,
  type OembedMeta,
} from "@plugins/integrations/plugins/youtube/plugins/oembed/server";
import {
  statusFromPlayerCode,
  type EmbedStatus,
} from "@plugins/integrations/plugins/youtube/core";
import { executeRows } from "@plugins/database/plugins/sql-rows/core";
import { defineLogSink } from "@plugins/primitives/plugins/log-channels/server";
import { serveValue } from "@plugins/network/plugins/live/server";
import {
  jukeboxVideoFacts,
  jukeboxVideoNames,
  resolveVideoStatus,
  type VideoEvidence,
  type VideoFacts,
  type VideoFactsQuery,
  type VideoNames,
  type VideoNamesQuery,
} from "../../core";
import { _jukeboxSongs, _jukeboxVideos } from "./tables";

const videoCheckLog = defineLogSink({
  id: "jukebox-video-check",
  description:
    "Jukebox dead videos: the oEmbed checks (a player's refusal, the library sweep) that got no answer or a code that says nothing about the video, and each sweep's tally.",
});

/**
 * The player refused `videoId` with `code`: record the player's evidence,
 * ask oEmbed, record its answer, and resolve the verdict from both — one
 * upsert, so the songs window sees one change.
 *
 * oEmbed giving no answer is not a failure (the player's evidence stands);
 * a failing write throws.
 */
export async function recordVideoRefused(
  videoId: string,
  code: number,
): Promise<EmbedStatus | null> {
  const playerVerdict = statusFromPlayerCode(code);
  const player = playerVerdict.kind === "decided" ? playerVerdict.status : null;
  const check = await checkOembed(videoId);
  let oembed: EmbedStatus | null = null;
  let oembedCode: number | null = null;
  let name: OembedName | null = null;
  if (check.kind === "unreachable") {
    videoCheckLog.publish(`${videoId}: no answer (${check.reason})`, "stderr");
  } else {
    oembedCode = check.code;
    name = nameOf(check.meta);
    if (check.verdict.kind === "decided") oembed = check.verdict.status;
    else {
      videoCheckLog.publish(
        `${videoId}: oEmbed answered ${check.code}, which says nothing about the video`,
        "stderr",
      );
    }
  }
  const answered = check.kind === "answered";
  // No answer now keeps oEmbed's last one, which the verdict still reads.
  // An undecided code (2, 5) keeps the player's last verdict, as no answer
  // from oEmbed keeps its last one.
  return db.transaction(async (tx) => {
    await lockVideos(tx, [videoId]);
    const [prev] = await tx
      .select({
        oembedStatus: _jukeboxVideos.oembedStatus,
        playerStatus: _jukeboxVideos.playerStatus,
      })
      .from(_jukeboxVideos)
      .where(eq(_jukeboxVideos.videoId, videoId));
    const status = resolveVideoStatus({
      player: player ?? prev?.playerStatus ?? null,
      oembed: answered ? oembed : (prev?.oembedStatus ?? null),
    });
    const now = new Date();
    const playerCols =
      player !== null
        ? {
            status,
            playerStatus: player,
            playerCode: code,
            playerCheckedAt: now,
          }
        : { status };
    const oembedCols = answered
      ? {
          oembedStatus: oembed,
          oembedCode,
          oembedCheckedAt: now,
          ...(name ?? {}),
        }
      : {};
    await tx
      .insert(_jukeboxVideos)
      .values({ videoId, ...playerCols, ...oembedCols })
      .onConflictDoUpdate({
        target: _jukeboxVideos.videoId,
        set: { ...playerCols, ...oembedCols },
      });
    return status;
  });
}

/**
 * Take each video's ledger lock for this transaction, in sorted order. Every
 * write resolves the verdict from the OTHER source's evidence it read first,
 * so two writers of one video (a player refusal and a sweep) must not read
 * before the other wrote: without the lock the later upsert would resolve
 * from stale evidence (a region block the player just reported overwritten
 * by oEmbed's `ok`).
 */
async function lockVideos(tx: DbExecutor, videoIds: readonly string[]) {
  for (const id of [...videoIds].sort()) {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`jukebox-video:${id}`}, 0))`,
    );
  }
}

// ── The sweep ────────────────────────────────────────────────────────────────

/** oEmbed requests in flight during a sweep (the chord trainer measured 12 as tolerated). */
const SWEEP_IN_FLIGHT = 8;

/** Answers written per upsert: one change for the live reads every 50 videos, not one per video. */
const SWEEP_WRITE_BATCH = 50;

/** A video's name, as a 200 from oEmbed gives it. */
interface OembedName {
  title: string;
  channel: string;
}

/** The name in oEmbed's answer; null when it gave none (not a 200, or an unreadable body). */
function nameOf(meta: OembedMeta | null): OembedName | null {
  if (meta === null) return null;
  if (meta.kind === "unreadable") {
    videoCheckLog.publish(
      `oEmbed's 200 named no video: ${meta.reason}`,
      "stderr",
    );
    return null;
  }
  return { title: meta.title, channel: meta.channel };
}

/** One oEmbed answer to record. */
interface OembedAnswer {
  videoId: string;
  code: number;
  status: EmbedStatus | null;
  /** Null: the answer named nothing — the name last given is kept. */
  name: OembedName | null;
}

/**
 * Record oEmbed's answers in one upsert, each verdict resolved against the
 * player's evidence already in the ledger (`resolveVideoStatus`).
 */
async function recordOembedAnswers(answers: readonly OembedAnswer[]) {
  if (answers.length === 0) return;
  await db.transaction(async (tx) => {
    await lockVideos(
      tx,
      answers.map((a) => a.videoId),
    );
    const prev = await tx
      .select({
        videoId: _jukeboxVideos.videoId,
        playerStatus: _jukeboxVideos.playerStatus,
      })
      .from(_jukeboxVideos)
      .where(
        inArray(
          _jukeboxVideos.videoId,
          answers.map((a) => a.videoId),
        ),
      );
    const player = new Map(prev.map((r) => [r.videoId, r.playerStatus]));
    const now = new Date();
    await tx
      .insert(_jukeboxVideos)
      .values(
        answers.map((a) => ({
          videoId: a.videoId,
          status: resolveVideoStatus({
            player: player.get(a.videoId) ?? null,
            oembed: a.status,
          }),
          oembedStatus: a.status,
          oembedCode: a.code,
          oembedCheckedAt: now,
          title: a.name?.title ?? null,
          channel: a.name?.channel ?? null,
        })),
      )
      .onConflictDoUpdate({
        target: _jukeboxVideos.videoId,
        set: {
          status: sql`excluded.status`,
          oembedStatus: sql`excluded.oembed_status`,
          oembedCode: sql`excluded.oembed_code`,
          oembedCheckedAt: sql`excluded.oembed_checked_at`,
          title: sql`coalesce(excluded.title, ${_jukeboxVideos.title})`,
          channel: sql`coalesce(excluded.channel, ${_jukeboxVideos.channel})`,
        },
      });
  });
}

/**
 * Ask oEmbed about every video a song links to that it has no decided answer
 * for (never asked, or answered with a code that says nothing), so the count
 * of videos deleted from YouTube covers the whole library — not only the ones
 * the player tried. Started from Explore (POST /api/jukebox/videos/sweep),
 * never on a schedule: it is the user's own library, checked when they ask.
 *
 * {@link SWEEP_IN_FLIGHT} requests at a time, each bounded by `checkOembed`'s
 * own timeout; answers are written {@link SWEEP_WRITE_BATCH} at a time. A video
 * oEmbed does not answer for is logged and left unchecked (the next sweep asks
 * again); a failing write throws.
 */
export const sweepVideosJob = defineJob({
  name: "jukebox.videos.sweep",
  description:
    "Checks with YouTube every Jukebox video not checked yet, so the library knows which songs were deleted from YouTube.",
  // One request per unchecked video (a few thousand at most), each bounded, but
  // nothing bounds the run shorter than the library.
  hold: "minutes",
  inProcess:
    "Answers are written every 50 videos and the sweep selects only the videos still unchecked, so a restart mid-run loses at most one batch of requests.",
  input: z.object({}),
  event: z.never(),
  dedup: "singleton",
  async run() {
    const rows = await executeRows(db, {
      query: sql`SELECT DISTINCT s.youtube_id AS id
          FROM ${_jukeboxSongs} s
          LEFT JOIN ${_jukeboxVideos} v ON v.video_id = s.youtube_id
         WHERE s.youtube_id IS NOT NULL AND v.oembed_status IS NULL
         ORDER BY s.youtube_id`,
      row: z.object({ id: z.string() }),
    });
    const queue = rows.map((r) => r.id);
    let pending: OembedAnswer[] = [];
    let unanswered = 0;
    let answered = 0;
    const flush = async () => {
      const batch = pending;
      pending = [];
      answered += batch.length;
      await recordOembedAnswers(batch);
    };
    // The first failing write stops every worker (none takes another video),
    // then the run fails with it — never a sweep half-running past its failure.
    let failed = false;
    const worker = async () => {
      for (
        let id = failed ? undefined : queue.shift();
        id !== undefined;
        id = failed ? undefined : queue.shift()
      ) {
        const check = await checkOembed(id);
        if (check.kind === "unreachable") {
          unanswered += 1;
          videoCheckLog.publish(`${id}: no answer (${check.reason})`, "stderr");
          continue;
        }
        const status =
          check.verdict.kind === "decided" ? check.verdict.status : null;
        if (status === null) {
          videoCheckLog.publish(
            `${id}: oEmbed answered ${check.code}, which says nothing about the video`,
            "stderr",
          );
        }
        pending.push({
          videoId: id,
          code: check.code,
          status,
          name: nameOf(check.meta),
        });
        if (pending.length >= SWEEP_WRITE_BATCH) {
          try {
            await flush();
          } catch (err) {
            failed = true;
            throw err;
          }
        }
      }
    };
    const runs = await Promise.allSettled(
      Array.from({ length: SWEEP_IN_FLIGHT }, worker),
    );
    const failure = runs.find((r) => r.status === "rejected");
    if (failure !== undefined) throw failure.reason;
    await flush();
    videoCheckLog.publish(
      `sweep: ${answered} of ${rows.length} videos answered, ${unanswered} gave no answer`,
    );
  },
});

// ── Naming videos ────────────────────────────────────────────────────────────

/** oEmbed requests in flight while one read names its videos. */
const NAME_IN_FLIGHT = 8;

/**
 * The names of `ids` (in their order). A video the ledger has no name for and
 * oEmbed has not refused (never asked, or answered `ok` before names were
 * kept) is asked once, and the answer recorded like the sweep's — the write
 * re-reads this value, which then finds every name in the ledger. A video
 * oEmbed does not answer for is left out, and asked again on the next read.
 */
async function loadVideoNames({ ids }: VideoNamesQuery): Promise<VideoNames> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return { names: [] };
  const rows = await db
    .select({
      videoId: _jukeboxVideos.videoId,
      title: _jukeboxVideos.title,
      channel: _jukeboxVideos.channel,
      oembedStatus: _jukeboxVideos.oembedStatus,
      oembedCheckedAt: _jukeboxVideos.oembedCheckedAt,
    })
    .from(_jukeboxVideos)
    .where(inArray(_jukeboxVideos.videoId, unique));
  const known = new Map<string, OembedName>();
  const asked = new Set<string>();
  for (const r of rows) {
    if (r.title !== null && r.channel !== null) {
      known.set(r.videoId, { title: r.title, channel: r.channel });
    } else if (r.oembedCheckedAt !== null && r.oembedStatus !== "ok") {
      asked.add(r.videoId); // oEmbed refused it: it has no name to give.
    }
  }
  const toAsk = unique.filter((id) => !known.has(id) && !asked.has(id));
  const answers: OembedAnswer[] = [];
  const worker = async () => {
    for (let id = toAsk.shift(); id !== undefined; id = toAsk.shift()) {
      const check = await checkOembed(id);
      if (check.kind === "unreachable") {
        videoCheckLog.publish(`${id}: no answer (${check.reason})`, "stderr");
        continue;
      }
      const name = nameOf(check.meta);
      if (name !== null) known.set(id, name);
      answers.push({
        videoId: id,
        code: check.code,
        status: check.verdict.kind === "decided" ? check.verdict.status : null,
        name,
      });
    }
  };
  await Promise.all(Array.from({ length: NAME_IN_FLIGHT }, worker));
  await recordOembedAnswers(answers);
  return {
    names: unique.flatMap((videoId) => {
      const name = known.get(videoId);
      return name === undefined ? [] : [{ videoId, ...name }];
    }),
  };
}

/**
 * `jukebox.video-names`: read by the queue panel for the Mix's picks. From
 * the ledger, so a recorded name (this read's own, a sweep's) re-reads it.
 */
export const jukeboxVideoNamesServed = serveValue(jukeboxVideoNames, {
  source: "db",
  reads: {
    tables: [_jukeboxVideos],
    reason: "a video's name is kept in the video ledger once oEmbed gave it",
  },
  loader: loadVideoNames,
});

// ── One video's facts ────────────────────────────────────────────────────────

/**
 * What the ledger knows about `videoId`: each source's evidence with its
 * date, the resolved verdict and the name oEmbed gave. Read only — opening a
 * song's info card asks YouTube nothing.
 */
async function loadVideoFacts({
  videoId,
}: VideoFactsQuery): Promise<VideoFacts> {
  const [row] = await db
    .select()
    .from(_jukeboxVideos)
    .where(eq(_jukeboxVideos.videoId, videoId));
  if (row === undefined) return { kind: "unknown" };
  return {
    kind: "known",
    status: row.status,
    player: evidenceOf(videoId, "player", {
      status: row.playerStatus,
      code: row.playerCode,
      at: row.playerCheckedAt,
    }),
    oembed: evidenceOf(videoId, "oembed", {
      status: row.oembedStatus,
      code: row.oembedCode,
      at: row.oembedCheckedAt,
    }),
    title: row.title,
    channel: row.channel,
  };
}

/**
 * One source's columns as its evidence: none when it never answered. Every
 * write sets a source's code with its date, so a date without a code is a
 * broken ledger row, said out loud.
 */
function evidenceOf(
  videoId: string,
  source: "player" | "oembed",
  cols: { status: EmbedStatus | null; code: number | null; at: Date | null },
): VideoEvidence | null {
  if (cols.at === null) return null;
  if (cols.code === null) {
    throw new Error(
      `jukebox_videos ${videoId}: ${source} answered at ${cols.at.toISOString()} with no code`,
    );
  }
  return { status: cols.status, code: cols.code, at: cols.at.toISOString() };
}

/** `jukebox.video-facts`: read by a song's info card, from the ledger. */
export const jukeboxVideoFactsServed = serveValue(jukeboxVideoFacts, {
  source: "db",
  reads: {
    tables: [_jukeboxVideos],
    reason: "a video's evidence and name live in the video ledger",
  },
  loader: loadVideoFacts,
});
