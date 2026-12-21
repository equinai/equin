import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { ExternalService } from "@plugins/integrations/plugins/billing/server";
import { gnuMirrorsService } from "../core";

export default {
  description:
    "The equin installer: install.sh's structured event stream (protocol v1 — plan, step, log, done and exit events, one zod schema in core) and the renderers that draw it. Its window sub-plugin is the native installer window. Its server barrel lists the gnu-mirrors download service (the pinned bash releases install.sh's tests build) in the external-service catalogue.",
  contributions: [ExternalService(gnuMirrorsService)],
} satisfies ServerPluginDefinition;
