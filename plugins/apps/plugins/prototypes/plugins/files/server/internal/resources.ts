import { serveValue } from "@plugins/network/plugins/live/server";
import {
  NO_SUCH_PROTOTYPE,
  foundPrototype,
  prototypeMeta,
  prototypesList,
} from "../../core";
import { listPrototypeMetas, readPrototypeMeta } from "./list";
import { noteMetaRead } from "./watcher";

/**
 * `prototypes.list` — re-reads every prototype's `index.html` on each notify.
 * External: the truth is the data dir, and the watcher (`watcher.ts`) notifies
 * when the tree really moved. Each meta's `rev` is what live frames cache-bust
 * on, so a re-broadcast reloads only the prototypes whose files changed.
 */
export const prototypesListServed = serveValue(prototypesList, {
  source: "external",
  changes: "notified",
  loader: async () => listPrototypeMetas(),
});

/**
 * `prototypes.meta` — one prototype's meta, read from its own folder (and the
 * tree's folder names, which its problems are judged against): what a tab on
 * one prototype waits for, never the whole tree's records. Notified by the
 * watcher like the list, per prototype whose meta may have changed. A name no
 * folder has answers `no-such-prototype`, as every per-prototype read does.
 */
export const prototypeMetaServed = serveValue(prototypeMeta, {
  source: "external",
  changes: "notified",
  loader: async ({ name }) => {
    noteMetaRead(name);
    const meta = await readPrototypeMeta(name);
    return meta === null ? NO_SUCH_PROTOTYPE : foundPrototype(meta);
  },
});
