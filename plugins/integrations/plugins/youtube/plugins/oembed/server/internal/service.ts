import { defineExternalService } from "@plugins/integrations/plugins/billing/server";
import { YOUTUBE_OEMBED } from "../../shared/service";

/** The one client every oEmbed request goes through. */
export const youtubeService = defineExternalService(YOUTUBE_OEMBED);
