import type { MachinePluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { startOutsideBrowser } from "../core";
import { handleStart, outsideBrowserLeaseDaemon } from "./internal/start";

export default {
  description:
    "The outside browser's backend half: POST /api/agent-sandbox/outside-browsers starts one detached lease process outside the Agent Bash sandbox — a bundle of bin/lease.ts serving the installed Chromium as a Playwright browser server on loopback — for the sandboxed script that asked, which holds it through a Unix socket it listens on. At most 8 leases per backend; each ends with its script.",
  httpRoutes: { [startOutsideBrowser.route]: handleStart },
  register: [outsideBrowserLeaseDaemon],
} satisfies MachinePluginDefinition;
