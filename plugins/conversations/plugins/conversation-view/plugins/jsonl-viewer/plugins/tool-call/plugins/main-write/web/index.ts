import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { JsonlViewerTool } from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/plugins/tool-call/web";
import {
  RequestPermissionInputSchema,
  RequestPermissionView,
  retiredRequestInput,
} from "./components/request-permission-view";
import {
  ReleasePermissionInputSchema,
  ReleasePermissionView,
  retiredReleaseInput,
} from "./components/release-permission-view";

export default {
  description:
    "Renders the request_permission MCP tool call as the live request card (auth/privileged-access's GrantCard): the permission asked for, the agent's reason and window length, Approve with Touch ID / Deny while it waits, then what happens under the open grant and Close now. release_permission as one line: what was handed back, each grant's chip (opening its card), or nothing to hand back — read through privileged-access's formatReleaseGrantAnswer/readReleaseGrantAnswer. The six tools they replaced (request_/release_ main_write, box_window, account_write), which old transcripts still hold, draw the same two cards.",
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
    // The tools request_permission / release_permission replaced: no agent has
    // them any more, old transcripts still hold their calls.
    JsonlViewerTool.Renderer({
      match: /request_main_write$/,
      icon: symbol("shield"),
      input: retiredRequestInput("main.write"),
      component: RequestPermissionView,
    }),
    JsonlViewerTool.Renderer({
      match: /request_box_window$/,
      icon: symbol("shield"),
      input: retiredRequestInput("box.window"),
      component: RequestPermissionView,
    }),
    JsonlViewerTool.Renderer({
      match: /request_account_write$/,
      icon: symbol("shield"),
      input: retiredRequestInput("account.write"),
      component: RequestPermissionView,
    }),
    JsonlViewerTool.Renderer({
      match: /release_main_write$/,
      icon: symbol("shield"),
      input: retiredReleaseInput("main.write"),
      component: ReleasePermissionView,
    }),
    JsonlViewerTool.Renderer({
      match: /release_box_window$/,
      icon: symbol("shield"),
      input: retiredReleaseInput("box.window"),
      component: ReleasePermissionView,
    }),
    JsonlViewerTool.Renderer({
      match: /release_account_write$/,
      icon: symbol("shield"),
      input: retiredReleaseInput("account.write"),
      component: ReleasePermissionView,
    }),
  ],
} satisfies PluginDefinition;
