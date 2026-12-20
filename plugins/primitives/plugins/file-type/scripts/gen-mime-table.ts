#!/usr/bin/env bun
/**
 * Regenerates `core/internal/mime-by-extension.json` from the installed
 * `mime-types` package (see `shared/mime-table.ts`).
 *
 * Usage: ./equin run plugins/primitives/plugins/file-type/scripts/gen-mime-table.ts
 */
import { joinAppPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import { writeGenerated } from "@plugins/framework/plugins/tooling/plugins/codegen/core";
import { getWorktreeRoot } from "@plugins/infra/plugins/spawn/core";
import { types } from "mime-types";
import { MIME_TABLE_REL_PATH, renderMimeTable } from "../shared/mime-table";

const root = await getWorktreeRoot();
await writeGenerated({
  file: joinAppPath(root, MIME_TABLE_REL_PATH),
  content: renderMimeTable(types),
});
console.log(`Wrote ${MIME_TABLE_REL_PATH}`);
