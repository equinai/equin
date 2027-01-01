import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { PrototypeKeptScans } from "@plugins/apps/plugins/prototypes/plugins/files/server";

export default {
  description:
    "The prototypes list's scans on a host without the computer (the browser composition): provides the PrototypeKeptScans host service as keeping nothing and having no change journal — nothing of a browser host outlives its page, so there is no restart to keep them for. Never booted by the desktop, whose listings and scans are kept in cache files.",
  contributions: [
    PrototypeKeptScans.provide({
      readListings: () => Promise.resolve(null),
      writeListings: () => Promise.resolve(),
      readScans: () => Promise.resolve(null),
      writeScans: () => Promise.resolve(),
      // No journal: nothing is kept to replay from.
      mark: () => Promise.resolve(null),
      changedSince: () =>
        Promise.reject(
          new Error(
            "no-kept-scans has no journal: changedSince is asked only of a mark, and mark() is always null here",
          ),
        ),
    }),
  ],
} satisfies ServerPluginDefinition;
