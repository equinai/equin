import type { ReactElement } from "react";
import {
  Pane,
  PaneChrome,
  defineRoute,
  resolveRow,
  useOpenPane,
  type ResolveResult,
} from "@plugins/primitives/plugins/pane/web";
import { useLive } from "@plugins/network/plugins/live/web";
import { debugApp } from "@plugins/apps/plugins/debug/plugins/shell/core";
import { pianoSessions } from "@plugins/apps/plugins/sonata/plugins/piano-capture/core";
import { SessionsView } from "./components/sessions-view";
import { SessionFile } from "./components/session-file";

const pianoSessionsRoute = defineRoute({
  id: "debug-piano-sessions",
  segment: "piano-sessions",
});

export const pianoSessionsPane = Pane.define({
  title: "Piano sessions",
  route: pianoSessionsRoute,
  app: debugApp,
  component: PianoSessionsBody,
});

function PianoSessionsBody(): ReactElement {
  const openPane = useOpenPane();
  const open = pianoSessionPane.useRouteEntry()?.params;
  return (
    <PaneChrome pane={pianoSessionsPane} layout="fill">
      <SessionsView
        selectedId={open?.id}
        linkTo={(id) => openPane.to(pianoSessionPane, { id }, { mode: "push" })}
      />
    </PaneChrome>
  );
}

// Detail (/debug/piano-sessions/piano-session/<id>): the session's MIDI file.
export const pianoSessionPane = Pane.define({
  title: "Piano session",
  route: defineRoute({
    id: "debug-piano-session",
    segment: "piano-session/:id",
    parent: pianoSessionsRoute,
  }),
  app: debugApp,
  useResolve: useResolveSession,
  component: PianoSessionBody,
});

function useResolveSession({ id }: { id: string }): ResolveResult {
  return resolveRow(useLive(pianoSessions, { id }));
}

function PianoSessionBody(): ReactElement {
  const { id } = pianoSessionPane.useParams();
  return (
    <PaneChrome pane={pianoSessionPane} layout="fill">
      <SessionFile id={id} />
    </PaneChrome>
  );
}
