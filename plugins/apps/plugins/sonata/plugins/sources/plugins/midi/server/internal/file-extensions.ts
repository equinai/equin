import { songFileExtensions } from "@plugins/apps/plugins/sonata/plugins/sources/plugins/folders/core";

// Alone in its module: the watched folders' index is rebuilt when it changes.
export const midiFileExtensions = songFileExtensions(import.meta, [
  ".mid",
  ".midi",
]);
