import { songFileExtensions } from "@plugins/apps/plugins/sonata/plugins/sources/plugins/folders/core";

// Alone in its module: the watched folders' index is rebuilt when it changes.
// Not `.xml`: most are not music, and a folder's every one would be tried.
export const musicXmlFileExtensions = songFileExtensions(import.meta, [
  ".musicxml",
  ".mxl",
]);
