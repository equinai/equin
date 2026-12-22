import { PermissionSettings } from "@plugins/auth/plugins/privileged-access/web";
import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { AlwaysFoldersSection } from "./components/always-folders";

export default {
  description:
    'The always-allowed folders in Settings → Permissions: every folder outside their own that agents may write in for good, because the user answered an agent\'s request with "Always allow", with who asked, why and when, and Remove.',
  contributions: [
    PermissionSettings.Section({
      id: "always-folders",
      component: AlwaysFoldersSection,
    }),
  ],
} satisfies PluginDefinition;
