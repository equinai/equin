import { defineDataDir } from "@plugins/infra/plugins/paths/core";

/**
 * What the prototypes list knows of each folder, kept across restarts:
 * `listings-<digest>.json` (every folder's listing and the journal mark they
 * hold as of, per digest of the small listing code) and `scans-<digest>.json`
 * (every folder's scan under its listing key, per digest of the scanning code).
 *
 * `cache`, and genuinely so: losing it costs one listing of the tree and one
 * read of every folder's bytes in the next list, never a wrong answer. Host-
 * global like the tree it describes; a file unwritten for a week (code no
 * backend runs any more) is dropped by the next write of the scans.
 */
export const keptScansDir = defineDataDir({
  kind: "cache",
  name: "prototypes-scans",
  owner: "apps/prototypes/files",
  description:
    "The prototypes list's per-folder listings and scans, kept across restarts — one file each per digest of the code that reads them",
  reclaim: { kind: "safe" },
});

export default [keptScansDir];
