import { defineSourceSet } from "@plugins/packages/plugins/source-digest/core";

// Alone with the reader it loads: its code stamps the metadata stored for every
// song, and `refresh-meta.ts` re-reads the library when it changes.
export {
  deriveMusicXmlSongMeta,
  type MusicXmlSongMeta,
} from "../../shared/parse";

/** The code every MusicXML song's stored length was read by. */
export const musicXmlSongMetaCode = defineSourceSet(
  "how a MusicXML document becomes its song's length",
);
musicXmlSongMetaCode.include(import.meta);
