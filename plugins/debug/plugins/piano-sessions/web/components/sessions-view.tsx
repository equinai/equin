import type { ReactElement } from "react";
import type { LinkTarget } from "@plugins/primitives/plugins/link-gesture/core";
import {
  DataView,
  defineDataView,
  liveDataSource,
} from "@plugins/primitives/plugins/data-view/web";
import { pianoSessions } from "@plugins/apps/plugins/sonata/plugins/piano-capture/core";

// Marker scraped by codegen (data-views.generated.ts). Must live in web/**.
const PIANO_SESSIONS_VIEW = defineDataView("debug.piano-sessions");

const sessionsSource = liveDataSource(pianoSessions, {
  surface: PIANO_SESSIONS_VIEW,
  searchable: ["source"],
});

/** Every recorded session, newest first. */
export function SessionsView({
  selectedId,
  linkTo,
}: {
  selectedId: string | undefined;
  linkTo: (id: string) => LinkTarget;
}): ReactElement {
  return (
    <DataView
      views={["table"]}
      source={sessionsSource}
      selectedRowId={selectedId}
      rowActivation={(s) => linkTo(s.id)}
      searchPlaceholder="Search pianos…"
      emptyState={
        <>
          Nothing recorded yet. A session is saved 3 minutes after its last
          note.
        </>
      }
    />
  );
}
