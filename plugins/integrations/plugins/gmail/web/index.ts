import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { ConfigV2 } from "@plugins/config_v2/web";
import { Auth } from "@plugins/auth/web";
import { useGmailEnabled } from "./internal/use-gmail-enabled";
import { gmailConfig } from "../shared/config";
import { gmailPermission } from "../core";

export {
  useGmailAccess,
  type GmailAccess,
  type GmailAccessBlocker,
} from "./internal/use-gmail-access";
export {
  GmailAccessAction,
  GMAIL_BLOCKER_BODY,
} from "./components/gmail-access-action";
export { GmailAccessEmptyState } from "./components/gmail-access-empty-state";

export default {
  description:
    "Gmail access toggle, its Google permission, and the shared 'fix my Gmail connection' affordance (and the empty state around it) consumers render in place of routing the user to Settings.",
  contributions: [
    ConfigV2.WebRegister({ descriptor: gmailConfig }),
    Auth.Permission({
      permission: gmailPermission,
      useEnabled: useGmailEnabled,
    }),
  ],
} satisfies PluginDefinition;
