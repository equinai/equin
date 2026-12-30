import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { ConfigV2 } from "@plugins/config_v2/server";
import { IdKinds } from "@plugins/ids/server";
import { pianoCaptureConfig, pianoSessionIdKind } from "../core";
import { pianoSessionsServed } from "./internal/resource";

export { _pianoSessions } from "./internal/tables";

export default {
  description:
    "Recorded piano sessions: the sonata_piano_sessions table (an index of the recorder's files) and the live sonata.piano-sessions collection over it. Registers the recorder's switch (Record my piano, off by default).",
  contributions: [
    ConfigV2.Register({ descriptor: pianoCaptureConfig }),
    IdKinds.Kind({ kind: pianoSessionIdKind }),
    ...pianoSessionsServed.declare,
  ],
} satisfies ServerPluginDefinition;
