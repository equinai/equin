import { boolField } from "@plugins/fields/plugins/bool/plugins/config/core";
import { textField } from "@plugins/fields/plugins/text/plugins/config/core";
import { defineExtensionShape } from "@plugins/infra/plugins/entity-extensions/core";
import { songsEntityRef } from "@plugins/apps/plugins/sonata/plugins/library/core";

/**
 * The watched-folder file a song mirrors, whatever its format
 * (`sonata_songs_ext_file`, 1:1 with `sonata_songs`, FK CASCADE on song
 * delete). A song with no row was not imported from a folder.
 *
 * `sourceMissing` is exposed to every list of songs; it declares its default,
 * which a song with no row reads, so it sorts and filters too.
 */
export const songFileShape = defineExtensionShape({
  key: "songId",
  fields: {
    // The file's absolute path: the key a re-import finds its song by.
    sourcePath: textField(),
    // The file is gone from a folder still watched. The song stays, playable
    // from its stored copy, and is badged.
    sourceMissing: boolField({ default: false }),
  },
  exposes: {
    parent: songsEntityRef,
    name: "file",
    // "File", not "Source": the library already lists a `source` field (which
    // input source a song came from).
    fields: { sourceMissing: { label: "File" } },
  },
});
