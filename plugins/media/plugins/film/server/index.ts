import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { ExternalService } from "@plugins/integrations/plugins/billing/server";
import { openGameArtService } from "../core";

export default {
  description:
    "Film engine: a composition of layers over captured app stills, animated by keyframe tracks and a 3D camera, rendered frame by frame in a headless page (renderAt(t) is a pure function of film time), mixed with a music bed and synthesized SFX, encoded to MP4. Its server barrel lists the opengameart download service (the CC0 sounds and music films are cut with) in the external-service catalogue.",
  contributions: [ExternalService(openGameArtService)],
} satisfies ServerPluginDefinition;
