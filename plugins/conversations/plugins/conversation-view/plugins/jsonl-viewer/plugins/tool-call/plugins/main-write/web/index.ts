import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { JsonlViewerTool } from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/plugins/tool-call/web";
import {
  RequestPermissionInputSchema,
  RequestPermissionView,
} from "./components/request-permission-view";
import {
  ReleasePermissionInputSchema,
  ReleasePermissionView,
} from "./components/release-permission-view";

export default {
  description:
    "Renders the request_permission MCP tool call as the live request card (auth/privileged-access's GrantCard): the permission asked for, the agent's reason and window length, Approve with Touch ID / Deny while it waits, then what happens under the open grant and Close now. release_permission as one line: what was handed back, each grant's chip (opening its card), or nothing to hand back — read through privileged-access's formatReleaseGrantAnswer/readReleaseGrantAnswer.",
  contributions: [
    JsonlViewerTool.Renderer({
      match: /request_permission$/,
      icon: symbol("shield"),
      input: RequestPermissionInputSchema,
      component: RequestPermissionView,
    }),
    JsonlViewerTool.Renderer({
      match: /release_permission$/,
      icon: symbol("shield"),
      input: ReleasePermissionInputSchema,
      component: ReleasePermissionView,
    }),
  ],
} satisfies PluginDefinition;
