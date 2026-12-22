import { z } from "zod";
import { defineEndpoint } from "@plugins/infra/plugins/endpoints/core";
import {
  ALWAYS_FOLDERS_MAX,
  AlwaysFolderSchema,
} from "@plugins/infra/plugins/launcher/plugins/granted-folders/core";
import { liveValue } from "@plugins/network/plugins/live/core";
import { cappedList } from "@plugins/packages/plugins/list-bound/core";

/** The permission an agent asks for: write in one folder outside its write list. */
export const FOLDER_WRITE_ID = "folder.write";

/** One always-allowed folder, as Settings lists it. */
export const AlwaysFolderRowSchema = AlwaysFolderSchema.pick({
  path: true,
  conversationId: true,
  reason: true,
  at: true,
}).extend({
  /** The path as a person reads it: the home as `~`. */
  shown: z.string(),
  /** Agents get it. False: it was replaced by a link or cannot be reached, so no write list holds it. */
  inForce: z.boolean(),
});
export type AlwaysFolderRow = z.infer<typeof AlwaysFolderRowSchema>;

/** The folders the user answered "Always allow" for on this instance, newest first. */
export const alwaysFolders = liveValue("privileged-access.always-folders", {
  schema: cappedList(AlwaysFolderRowSchema, { max: ALWAYS_FOLDERS_MAX }),
  needsMachine: { feature: "Letting agents write in a folder" },
});

/** Take an always-allowed folder back. */
export const removeAlwaysFolder = defineEndpoint({
  route: "POST /api/privileged-access/always-folders/remove",
  body: z.object({ path: z.string().startsWith("/") }),
  needsMachine: { feature: "Letting agents write in a folder" },
});
