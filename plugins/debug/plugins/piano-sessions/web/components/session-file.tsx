import type { ReactElement } from "react";
import { RowView, useLive } from "@plugins/network/plugins/live/web";
import { FileView } from "@plugins/primitives/plugins/file-viewer/web";
import { pianoSessions } from "@plugins/apps/plugins/sonata/plugins/piano-capture/core";

/** One session's `.mid` in the file viewer (Sonata's mini player). */
export function SessionFile({ id }: { id: string }): ReactElement {
  return (
    <RowView row={useLive(pianoSessions, { id })} missing={null}>
      {(session) => <FileView file={{ fs: "computer", path: session.path }} />}
    </RowView>
  );
}
