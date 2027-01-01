import { _songs } from "@plugins/apps/plugins/sonata/plugins/library/server";
import { defineEntity } from "@plugins/infra/plugins/entities/server";
import { defineExtension } from "@plugins/infra/plugins/entity-extensions/server";
import { songFileShape } from "../../core";
import { refusedFilesEntityRef } from "../../shared/refused";

export const songFile = defineExtension(_songs, "file", songFileShape, {
  columns: { sourceMissing: { default: false } },
});
export const _songFileExt = songFile.table; // drizzle-kit discovery

// Files of the watched folders no song could be made of. A row lives as long
// as its file is there and still refused.
export const refusedFiles = defineEntity(refusedFilesEntityRef, {
  primaryKey: "path",
  columns: { dismissed: { default: false } },
});
export const _refusedFiles = refusedFiles.table;
