import { serveCollection } from "@plugins/network/plugins/live/server";
import { privilegedNoted } from "../../core";
import { _privilegedNoted } from "./tables";

export const privilegedNotedServed = serveCollection(privilegedNoted, {
  from: _privilegedNoted,
});
