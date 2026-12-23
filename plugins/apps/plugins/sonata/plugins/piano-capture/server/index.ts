import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { IdKinds } from "@plugins/ids/server";
import { pianoSessionIdKind } from "../core";
import { pianoSessionsServed } from "./internal/resource";

export { _pianoSessions } from "./internal/tables";

export default {
  description:
    "Recorded piano sessions: the sonata_piano_sessions table (an index of the recorder's files) and the live sonata.piano-sessions collection over it.",
  contributions: [
    IdKinds.Kind({ kind: pianoSessionIdKind }),
    ...pianoSessionsServed.declare,
  ],
} satisfies ServerPluginDefinition;
