// Driving the printed sheet from an e2e script: songs written for it, its
// layout, its learning aids' switches, and what stands where on a line.

export {
  aidSwitch,
  deleteSong,
  importMusicXml,
  noteBoxes,
  openSection,
  openSheet,
  pauseButton,
  pianoPiece,
  playButton,
  playedLine,
  setAids,
  sheetReady,
} from "./internal/songs";
export type { NoteBox } from "./internal/songs";
