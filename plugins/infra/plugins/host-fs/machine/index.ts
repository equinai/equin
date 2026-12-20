import type { MachinePluginDefinition } from "@plugins/framework/plugins/server-core/core";
import {
  computerDirPeekServed,
  computerFileListingServed,
} from "./internal/listing";
import { computerVolumeServed, computerVolumesServed } from "./internal/reads";
import {
  computerFileBytesServed,
  computerFileStatServed,
  computerFileTextServed,
  computerPathKindServed,
  handleComputerFileRaw,
} from "./internal/file-system";
import {
  computerFileAdd,
  computerFileCompress,
  computerFileCopy,
  computerFileCreate,
  computerFileDelete,
  computerFileExtract,
  computerFileMove,
  computerFileOpen,
  computerFileRaw,
  computerFileRename,
  computerFileTrash,
  computerFileWrite,
} from "@plugins/infra/plugins/paths/plugins/file-systems/core";
import { FileSystemProvided } from "@plugins/infra/plugins/paths/plugins/file-systems/server";
import { computerFileCompletionsServed } from "./internal/complete";
import {
  handleAdd,
  handleCompress,
  handleCopy,
  handleCreate,
  handleDelete,
  handleExtract,
  handleMove,
  handleOpen,
  handleRename,
  handleTrash,
  handleWrite,
} from "./internal/routes";

export { hostPathVersion, watchHostPath } from "./internal/version";
export { watchHostDir } from "./internal/watch-dir";
export { listHostPath } from "../server/internal/list";
export {
  refusalFor,
  resolveOrRefuse,
  resolvedOrNull,
  type HostFsFailure,
} from "./internal/refuse";

export default {
  description:
    "host-fs's desktop half: the computer's disk as a file system — file-systems' `computer` declarations, provided as FileSystemProvided(\"computer\"), each pushed from the shared dir hub while read and refusing missing / denied / … paths by code: files.computer.list (a folder's entries, key-range-paged by name, cut from one held listing per folder; its path / parent / total / within as the meta sibling) / .peek (a folder's child names, capped) / .stat / .kind (what a path is, not watching a folder's entries) / .text / .bytes / .complete (a typed path's folder completions, capped) / .volume (a snapshot) / .volumes (the browsable volumes mounted under /Volumes, read from mount(8), pushed from a watch of /Volumes) and GET /api/files/computer/raw — plus hostPathVersion / watchHostPath / watchHostDir, which stamp and watch any absolute host path or folder (an archive member through its archive file). And the routes, each needsMachine: GET /api/files/computer/raw (the bytes of any path the user account can read — filesystem permissions are the boundary) and file-systems' computer writes: POST open (Open with default app, Reveal in Finder), POST extract (an archive beside itself), POST move (paths into a folder, a taken name answered `exists` until the caller resolves it), POST copy (a paste: paths into a folder, a taken name numbered, never replaced), POST compress (entries of one folder into a .zip beside them) and the edits — POST create (an empty file or folder, a taken name numbered), add (a new file holding the body's bytes — a pasted image —, numbered the same way), rename (never replacing), delete, trash (macOS's `trash`, Put Back intact) and write (UTF-8 text, atomic, refused as `changed` when the file no longer holds the text the edit began from) — the POSTs refused unless the Origin is the app's own *.localhost.",
  httpRoutes: {
    [computerFileOpen.route]: handleOpen,
    [computerFileExtract.route]: handleExtract,
    [computerFileMove.route]: handleMove,
    [computerFileCopy.route]: handleCopy,
    [computerFileCompress.route]: handleCompress,
    [computerFileCreate.route]: handleCreate,
    [computerFileAdd.route]: handleAdd,
    [computerFileRename.route]: handleRename,
    [computerFileDelete.route]: handleDelete,
    [computerFileTrash.route]: handleTrash,
    [computerFileWrite.route]: handleWrite,
    [computerFileRaw.route]: handleComputerFileRaw,
  },
  contributions: [
    ...computerFileListingServed.declare,
    ...computerDirPeekServed.declare,
    ...computerFileCompletionsServed.declare,
    ...computerFileStatServed.declare,
    ...computerPathKindServed.declare,
    ...computerFileTextServed.declare,
    ...computerFileBytesServed.declare,
    ...computerVolumeServed.declare,
    ...computerVolumesServed.declare,
    FileSystemProvided("computer"),
  ],
} satisfies MachinePluginDefinition;
