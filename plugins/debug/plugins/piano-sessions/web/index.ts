import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { Pane } from "@plugins/primitives/plugins/pane/web";
import { DebugApp } from "@plugins/apps/plugins/debug/plugins/shell/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { pianoSessionPane, pianoSessionsPane } from "./panes";

export default {
  description:
    "Debug → Piano sessions: every session the piano recorder saved, newest first, each opening its MIDI file in the file viewer.",
  contributions: [
    Pane.Register({ pane: pianoSessionsPane }),
    Pane.Register({ pane: pianoSessionPane }),
    DebugApp.Sidebar({
      id: "piano-sessions",
      title: "Piano sessions",
      icon: symbol("piano"),
      opens: { pane: pianoSessionsPane, params: {} },
    }),
  ],
  slots: {
    pianoSessions: pianoSessionsPane,
    pianoSession: pianoSessionPane,
  },
} satisfies PluginDefinition;
