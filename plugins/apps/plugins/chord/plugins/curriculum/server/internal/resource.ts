import { db } from "@plugins/database/server";
import { serveValue } from "@plugins/network/plugins/live/server";
import {
  _chordIndexRequest,
  _chordIndexState,
} from "@plugins/apps/plugins/chord/plugins/song-index/server";
import { chordCatalog, chordCurriculum } from "../../core";
import { loadCatalogState } from "./catalog";
import { loadSelection } from "./state";
import { _chordCatalog, _chordCurriculum } from "./tables";

// What the learner has chosen, pushed again on every change: the change feed
// carries each committed `chord_curriculum` write here (its declared read), and
// the new selection goes to every observing tab.
export const chordCurriculumServed = serveValue(chordCurriculum, {
  source: "db",
  reads: {
    tables: [_chordCurriculum],
    reason: "a singleton row: any write changes the one selection",
  },
  loader: () => loadSelection(db),
});

// The catalog of the song index, as its build job stored it (`catalog.ts`): the
// loader reads the index's two state rows and the stored row, so a write to any
// of them pushes it — `not-ready` while a load runs, the catalog once the build
// that follows it lands.
export const chordCatalogServed = serveValue(chordCatalog, {
  source: "db",
  reads: {
    tables: [_chordCatalog, _chordIndexState, _chordIndexRequest],
    reason:
      "three singleton rows: the stored catalog, and the index state that says whether it describes the loaded index",
  },
  loader: () => loadCatalogState(),
});
