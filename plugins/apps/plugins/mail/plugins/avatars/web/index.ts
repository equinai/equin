import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { Auth } from "@plugins/auth/web";
import { contactPhotosPermission } from "../core";

export { SenderAvatar } from "./components/sender-avatar";

export default {
  description:
    "Mail's sender pictures, web half: SenderAvatar — a sender's Google contact photo or their domain's BIMI brand logo in the caller's round box, the initials in its place while not known, when there is none or when it would not load (an address never asked for is asked for once, batched per tick); and the contacts permission in Settings → Accounts (under Google), so the Accounts pane offers the grant.",
  contributions: [Auth.Permission({ permission: contactPhotosPermission })],
} satisfies PluginDefinition;
