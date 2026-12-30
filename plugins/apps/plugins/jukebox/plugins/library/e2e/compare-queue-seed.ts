// Empties this build's shared play queue, so each state of the prototype
// (proto-1792801597-cohp0r) opens on the bar it shows: "Nothing playing". The
// queue is one row every page and device shares and it outlives a session, so
// without this a scene shows whatever the last one played. The scenes that
// play start the music themselves, in their appSetup.
import { openDeployDb } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { MappingSeed } from "@plugins/apps/plugins/prototypes/plugins/compare/core";
import { EMPTY_QUEUE } from "@plugins/apps/plugins/jukebox/plugins/player/core";

const seed: MappingSeed = {
  what: "the shared play queue, empty",
  run: async () => {
    const db = openDeployDb();
    try {
      await db.query(
        `insert into jukebox_playback (singleton, queue, active)
         values (true, $1, null)
         on conflict (singleton) do update
           set queue = excluded.queue, active = null,
               revision = jukebox_playback.revision + 1`,
        [JSON.stringify(EMPTY_QUEUE)],
      );
      return "nothing playing, nothing queued";
    } finally {
      await db.close();
    }
  },
};

export default seed;
