import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { Auth } from "@plugins/auth/web";
import { MailProviderUi } from "@plugins/apps/plugins/mail/plugins/provider/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { GmailConnect } from "./components/gmail-connect";
import { GmailPushSetup } from "./internal/push-setup";
import { useGmailPushIntegrationStatus } from "./internal/use-push-status";
import { usePushSetUp } from "./internal/use-push-set-up";
import { gmailPushPermission, gmailThreadUrl } from "../core";

export default {
  description:
    "The Gmail provider's browser half: its connect surface for Mail and where a thread opens in Gmail (Open in Gmail) (the shared Gmail access state and the control that fixes it, in place), and Gmail instant updates in Settings → Accounts (under Google): grant the Pub/Sub scope, turn on the Pub/Sub API in the OAuth client's project, then Enable — which creates the topic, Gmail's publisher grant, this backend's subscription and the watch — and, once on, whether it delivers and Turn off.",
  contributions: [
    MailProviderUi.Connect({
      id: "gmail",
      label: "Gmail",
      component: GmailConnect,
      threadUrl: gmailThreadUrl,
    }),
    // Pub/Sub, while instant updates are set up: the account pane offers the
    // grant and the health report's Accounts row names it when it is missing.
    Auth.Permission({
      permission: gmailPushPermission,
      useEnabled: usePushSetUp,
    }),
    Auth.Integration({
      id: "gmail-instant-updates",
      name: "Gmail instant updates",
      icon: symbol("bolt"),
      service: "Google",
      description: "New mail in Mail the moment it arrives (Pub/Sub push).",
      setup: GmailPushSetup,
      useStatus: useGmailPushIntegrationStatus,
    }),
  ],
} satisfies PluginDefinition;
