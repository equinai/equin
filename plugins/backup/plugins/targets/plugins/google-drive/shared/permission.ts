import { defineOAuthPermission } from "@plugins/auth/core";

export const driveBackupPermission = defineOAuthPermission({
  providerId: "google",
  scopes: ["https://www.googleapis.com/auth/drive.file"],
  feature: "Back up to Google Drive",
  whenMissing: "attention",
});
