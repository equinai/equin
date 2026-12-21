import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { Trigger } from "@plugins/infra/plugins/events/server";
import {
  approversChanged,
  grantClosed,
  Permissions,
} from "@plugins/auth/plugins/privileged-access/server";
import { approversPushJob } from "./internal/approvers-push";
import { boxWindow, closeBoxWindowJob } from "./internal/windows";

export {
  BOX_WINDOW_RELEASE,
  boxWindow,
  boxWindowAsk,
  boxWindowPlace,
  BoxWindowScopeSchema,
  readBoxWindow,
  type BoxWindowScope,
} from "./internal/windows";

export {
  ensureInspectPublicKey,
  ensureTierPublicKey,
  readInspectKey,
  readTierKey,
  tierKeyComment,
  type BoxTier,
} from "./internal/inspect-key";

export default {
  description:
    "Each server's box-access keys (machine-scoped secrets): readTierKey(tier, serverId) answers set or missing; ensureTierPublicKey mints a tier's pair on first use and answers its authorized_keys line — converge's call, the only writer (tier 1 inspect, 2 each site's equin-site-<site>, 3 root's forced window-shell). Declares the box.window permission (auth/privileged-access's registry; asked with request_permission, main only): a tier-2 or tier-3 window on a site's box, or a tier-3 one on a server that hosts no site — the user signs it with a passkey and the box verifies it; readBoxWindow reads a conversation's open one as ./equin box sends it. A window closing on main is closed on the box too (box-access.window-close, through the tier-3 key), and an approver passkey added or removed on main is applied on every box (box-access.approvers-push: the box verifies the signed approvers.change itself).",
  contributions: [
    Permissions.Permission(boxWindow),
    Trigger({
      on: grantClosed,
      do: closeBoxWindowJob,
      with: {},
      oneShot: false,
    }),
    Trigger({
      on: approversChanged,
      do: approversPushJob,
      with: {},
      oneShot: false,
    }),
  ],
  register: [closeBoxWindowJob, approversPushJob],
} satisfies ServerPluginDefinition;
