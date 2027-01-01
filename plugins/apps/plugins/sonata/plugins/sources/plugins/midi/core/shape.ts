import { nullable } from "@plugins/fields/core";
import { intField } from "@plugins/fields/plugins/int/plugins/config/core";
import { textField } from "@plugins/fields/plugins/text/plugins/config/core";
import { defineExtensionShape } from "@plugins/infra/plugins/entity-extensions/core";
import { songsEntityRef } from "@plugins/apps/plugins/sonata/plugins/library/core";

/**
 * One song's persisted MIDI data, stored in the `sonata_songs_ext_midi`
 * entity-extension table owned by this source plugin (1:1 with `sonata_songs`,
 * FK CASCADE on song delete), which `server/internal/tables.ts` builds from this
 * shape.
 *
 * `trackCount` is EXPOSED to every list of songs (the library), sorted and
 * filtered server-side. It has no default, so a song with no MIDI (no
 * extension row) reads null.
 */
export const songMidiShape = defineExtensionShape({
  key: "songId",
  fields: {
    // Points at the stored `.mid` bytes.
    attachmentId: textField(),
    // The file-derived note-bearing track count shown on the card.
    trackCount: intField({ label: "Tracks" }),
    // SHA-256 hex of the raw `.mid` bytes — the content-dedup key. The same file
    // moved to another folder, re-scanned, or re-uploaded collapses into the one
    // song carrying this hash. Null = imported before content-hash dedup existed
    // (backfilled at boot) or its backing attachment file is gone.
    contentHash: nullable(textField()),
  },
  // The dedup key is the server's business (`server/internal/import.ts`); the
  // browser never reads it.
  serverOnly: ["contentHash"],
  exposes: {
    parent: songsEntityRef,
    name: "midi",
    fields: { trackCount: {} },
  },
});
