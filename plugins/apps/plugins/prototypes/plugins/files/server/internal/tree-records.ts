import { prototypesFiles } from "@plugins/apps/plugins/prototypes/server";
import { PrototypeKeptScans } from "./kept-scans-store";
import { PrototypeRecords } from "./records";

/**
 * The server's records of the prototypes tree (`records.ts`), over the app's
 * file root — moved by the watcher (`watcher.ts`), read by the list, kept
 * across restarts (with the journal mark they hold as of) by the host's
 * `PrototypeKeptScans` (read when
 * used: a host service answers only once the graph booted).
 */
export const prototypeRecords = new PrototypeRecords(prototypesFiles, {
  readListings: () => PrototypeKeptScans.get().readListings(),
  writeListings: (encoded) => PrototypeKeptScans.get().writeListings(encoded),
  readScans: () => PrototypeKeptScans.get().readScans(),
  writeScans: (encoded) => PrototypeKeptScans.get().writeScans(encoded),
  mark: () => PrototypeKeptScans.get().mark(),
  changedSince: (mark) => PrototypeKeptScans.get().changedSince(mark),
});
