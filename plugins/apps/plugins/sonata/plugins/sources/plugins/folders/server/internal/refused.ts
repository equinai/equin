import { eq } from "drizzle-orm";
import { db } from "@plugins/database/server";
import { implement } from "@plugins/infra/plugins/endpoints/server";
import { serveCollection } from "@plugins/network/plugins/live/server";
import { dismissRefusedSongFile, refusedSongFiles } from "../../shared/refused";
import { _refusedFiles, refusedFiles } from "./tables";

export const refusedSongFilesServed = serveCollection(refusedSongFiles, {
  from: refusedFiles,
  where: eq(_refusedFiles.dismissed, false),
});

export const handleDismissRefusedSongFile = implement(
  dismissRefusedSongFile,
  async ({ body }) => {
    await db
      .update(_refusedFiles)
      .set({ dismissed: true })
      .where(eq(_refusedFiles.path, body.path));
  },
);
