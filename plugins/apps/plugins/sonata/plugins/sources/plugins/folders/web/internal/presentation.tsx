import { Badge } from "@plugins/primitives/plugins/css/plugins/badge/web";
import { FieldPresentation } from "@plugins/network/plugins/live/web";
import { songFileShape } from "../../core";

/**
 * The File field of every list of songs: does this folder-imported song's
 * backing file still exist on disk? The song stays (and stays playable
 * from its copied attachment) but is visibly flagged.
 *
 * A bool, so "show me the songs whose file vanished" is a filter preset run on
 * the server rather than a visual scan. The cell overrides the inherited
 * checkbox: a present file renders nothing, so an ordinary song's card is
 * unchanged. A flag, so the record recipe draws it after the title.
 */
export const sourceMissingPresentation = FieldPresentation.Register({
  owner: songFileShape.exposure,
  fields: {
    sourceMissing: {
      cell: (missing) =>
        missing ? <Badge variant="failed">File missing</Badge> : null,
    },
  },
});
