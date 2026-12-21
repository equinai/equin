import { defineAssetMirror } from "@plugins/infra/plugins/asset-mirror/server";
import { emojibaseSource } from "../../shared/source";
import { emojibaseService } from "./service";

/**
 * The emojibase mirror: the emojibase-data release the picker reads, pinned
 * in the base URL (a version bump is a reviewed diff here, then a re-pin),
 * fetched through jsDelivr's `emojibase-cdn` service client.
 */
export const emojibaseMirror = defineAssetMirror({
  source: emojibaseSource,
  service: emojibaseService,
  remoteBaseUrl: "https://cdn.jsdelivr.net/npm/emojibase-data@17.0.0",
});
