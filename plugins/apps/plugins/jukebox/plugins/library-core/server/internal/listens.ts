import { db } from "@plugins/database/server";
import {
  jukeboxListenIdKind,
  type JukeboxSongId,
  type ListenKind,
} from "../../core";
import { _jukeboxListens } from "./tables";

/** One listen of a song: heard (`play`) or left early (`skip`), and when. */
export interface SongListen {
  readonly songId: JukeboxSongId;
  readonly kind: ListenKind;
  readonly at: Date;
}

/**
 * Appends listens to the log. The player's are dated now; a fixture's are its
 * past. The song's foreign key refuses an id that is no song.
 */
export async function insertListens(
  listens: readonly SongListen[],
): Promise<void> {
  if (listens.length === 0) return;
  await db
    .insert(_jukeboxListens)
    .values(listens.map((l) => ({ id: jukeboxListenIdKind.mint(), ...l })));
}
