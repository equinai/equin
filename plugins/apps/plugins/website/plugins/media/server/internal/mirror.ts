import { defineAssetMirror } from "@plugins/infra/plugins/asset-mirror/server";
import { websiteMediaSource } from "../../core";
import { websiteMediaService } from "./service";

/**
 * The website-media mirror: the assets of the `website-media` GitHub release,
 * fetched through the `website-media-release` service's client.
 */
export const websiteMediaMirror = defineAssetMirror({
  source: websiteMediaSource,
  service: websiteMediaService,
  remoteBaseUrl:
    "https://github.com/equinai/equin/releases/download/website-media",
});
