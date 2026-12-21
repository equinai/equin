import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { defineWallpaperProvider } from "@plugins/apps/plugins/desktop/plugins/wallpaper/server";
import { searchOpenverse } from "./internal/search";
import { ExternalService } from "@plugins/integrations/plugins/billing/server";
import { openverseService } from "./internal/service";

export default {
  description:
    "Openverse wallpaper search provider: maps a query to open-license image results via the Openverse API (sent through its openverse service client), registered into the generic wallpaper provider registry.",
  register: [
    defineWallpaperProvider({ id: "openverse", search: searchOpenverse }),
  ],
  contributions: [ExternalService(openverseService)],
} satisfies ServerPluginDefinition;
