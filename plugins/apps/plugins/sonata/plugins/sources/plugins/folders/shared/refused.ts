import { z } from "zod";
import type { FieldsRecord } from "@plugins/fields/core";
import { boolField } from "@plugins/fields/plugins/bool/plugins/config/core";
import { dateField } from "@plugins/fields/plugins/date/plugins/config/core";
import { textField } from "@plugins/fields/plugins/text/plugins/config/core";
import { defineEndpoint } from "@plugins/infra/plugins/endpoints/core";
import { entityRef } from "@plugins/infra/plugins/entities/core";
import { liveCollection } from "@plugins/network/plugins/live/core";

const refusedFileFields = {
  /** The file's absolute path. */
  path: textField(),
  /** Why no song could be made of it, as its format says it. */
  reason: textField(),
  /** SHA-256 of the refused bytes: a dismissal holds until they change. */
  contentHash: textField(),
  dismissed: boolField({ default: false }),
  refusedAt: dateField(),
} satisfies FieldsRecord;

export const refusedFilesEntityRef = entityRef(
  "sonata_refused_song_files",
  refusedFileFields,
);

/** The watched folders' files that could not be imported and were not dismissed. */
export const refusedSongFiles = liveCollection("sonata.refused-song-files", {
  from: refusedFilesEntityRef,
  carry: { pick: ["path", "reason", "refusedAt"] },
  id: "path",
  sortable: ["refusedAt"],
  default: { orderBy: [["refusedAt", "desc"]], limit: 5 },
  maxLimit: 200,
});

/** Stop showing a refused file, until its content changes. */
export const dismissRefusedSongFile = defineEndpoint({
  route: "POST /api/sonata/song-files/dismiss",
  body: z.object({ path: z.string() }),
});
