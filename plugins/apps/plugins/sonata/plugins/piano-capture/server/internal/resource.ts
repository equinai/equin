import { serveCollection } from "@plugins/network/plugins/live/server";
import { pianoSessions } from "../../core";
import { _pianoSessions } from "./tables";

export const pianoSessionsServed = serveCollection(pianoSessions, {
  from: _pianoSessions,
});
