import { eq } from "drizzle-orm";
import { db } from "@plugins/database/server";
import { readAttachmentBytes } from "@plugins/infra/plugins/attachments/server";
import { defineWarmup } from "@plugins/infra/plugins/warmup/server";
import {
  _songs,
  updateSongMeta,
} from "@plugins/apps/plugins/sonata/plugins/library/server";
import { yieldMacrotask } from "@plugins/packages/plugins/macrotask-yield/core";
import { deriveMusicXmlSongMeta, musicXmlSongMetaCode } from "./song-meta";
import { _songMusicXmlExt } from "./tables";

/**
 * Bring every song's stored length up to what the reader now makes of its
 * document (a fermata it did not hold before). Title and composer are the
 * user's to edit, and are left alone; a song whose length is right is not
 * written.
 */
async function refreshSongLengths(): Promise<void> {
  const songs = await db
    .select({
      id: _songs.id,
      durationSec: _songs.durationSec,
      endBeat: _songs.endBeat,
      attachmentId: _songMusicXmlExt.attachmentId,
    })
    .from(_songMusicXmlExt)
    .innerJoin(_songs, eq(_songs.id, _songMusicXmlExt.songId));
  for (const song of songs) {
    const bytes = await readAttachmentBytes(song.attachmentId);
    const { durationSec, endBeat } = deriveMusicXmlSongMeta(
      new TextDecoder().decode(bytes),
    );
    if (
      Math.abs(durationSec - song.durationSec) > 1e-3 ||
      Math.abs(endBeat - song.endBeat) > 1e-3
    )
      await updateSongMeta({ id: song.id, durationSec, endBeat });
    await yieldMacrotask();
  }
}

export const musicXmlLengthsWarmup = defineWarmup({
  name: "sonata.musicxml.lengths",
  description:
    "Re-reads the length of every song imported from a MusicXML score after the way scores are read changes.",
  scope: "worktree",
  derivedFrom: () => [musicXmlSongMetaCode],
  run: refreshSongLengths,
});
