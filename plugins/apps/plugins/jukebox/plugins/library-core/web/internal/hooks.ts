import { useEndpointMutation } from "@plugins/infra/plugins/endpoints/web";
import { useLive } from "@plugins/network/plugins/live/web";
import type { ResourceResult } from "@plugins/network/plugins/live/plugins/live-state/web";
import { useTagTree } from "@plugins/tag-tree/plugins/engine/web";
import {
  addSong,
  addSongs,
  deleteSong,
  deleteSongs,
  fileSuggestedInbox,
  jukeboxArtists,
  jukeboxTagTree,
  recordListen,
  replaceSongVideo,
  reportVideoRefused,
  sweepVideos,
  updateSong,
  recordSearch,
  type JukeboxArtist,
  type JukeboxTag,
} from "../../core";

/** Every artist, live, by name. */
export function useJukeboxArtists(): ResourceResult<JukeboxArtist[]> {
  return useLive(jukeboxArtists);
}

/**
 * The whole tag tree, live, as flat rows (rank order; `parentId` links them).
 * Its writes are `useTagTreeActions(jukeboxTagTree)` (the tag-tree engine).
 */
export function useJukeboxTags(): ResourceResult<JukeboxTag[]> {
  return useTagTree(jukeboxTagTree);
}

/** Save a link as a song (into the inbox). Branch on `added` / `already-saved`. */
export function useAddSong() {
  return useEndpointMutation(addSong);
}

/** Save several links as songs in one write. Answers which were `added` and which `alreadySaved`. */
export function useAddSongs() {
  return useEndpointMutation(addSongs);
}

/** Delete several songs in one write (a batch save undone). */
export function useDeleteSongs() {
  return useEndpointMutation(deleteSongs);
}

/** Edit a song: title, artist (by name; null clears), tags, inbox. */
export function useUpdateSong() {
  return useEndpointMutation(updateSong);
}

/** Give a song a new YouTube video. Branch on `replaced` / `already-saved`. */
export function useReplaceSongVideo() {
  return useEndpointMutation(replaceSongVideo);
}

export function useDeleteSong() {
  return useEndpointMutation(deleteSong);
}

/** Report a video the player could not play (its `onError` code): the ledger records it and checks oEmbed. */
export function useReportVideoRefused() {
  return useEndpointMutation(reportVideoRefused);
}

/** File every inbox song that has a suggested artist under it. */
export function useFileSuggestedInbox() {
  return useEndpointMutation(fileSuggestedInbox);
}

/** Start checking every video not checked yet with YouTube (a background sweep; joins one already running). */
export function useSweepVideos() {
  return useEndpointMutation(sweepVideos);
}

/** Record that a song was played or skipped (the player's listens). */
export function useRecordListen() {
  return useEndpointMutation(recordListen);
}

/** Record a search as acted on: it becomes the latest recent search. */
export function useRecordSearch() {
  return useEndpointMutation(recordSearch);
}
