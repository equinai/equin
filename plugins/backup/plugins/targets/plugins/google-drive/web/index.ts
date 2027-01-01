import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { ConfigV2 } from "@plugins/config_v2/web";
import { Auth } from "@plugins/auth/web";
import { useDriveBackupEnabled } from "./internal/use-drive-backup-enabled";
import { googleDriveBackupConfig } from "../shared/config";
import { driveBackupPermission } from "../shared/permission";

export default {
  description: "Config UI for Google Drive backup target.",
  contributions: [
    ConfigV2.WebRegister({ descriptor: googleDriveBackupConfig }),
    Auth.Permission({
      permission: driveBackupPermission,
      useEnabled: useDriveBackupEnabled,
    }),
  ],
} satisfies PluginDefinition;
