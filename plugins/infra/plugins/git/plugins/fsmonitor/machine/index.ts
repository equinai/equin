import type { MachinePluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { ExternalService } from "@plugins/integrations/plugins/billing/server";
import { kernelOrgMirrorsService } from "../core";

// A machine barrel of its own: the server barrel is loaded by every ./equin
// invocation (worktree → fsmonitor), whose closure must not reach the billing
// server.
export default {
  description:
    "Lists the kernel-org-mirrors download service (where the pinned git source the fsmonitor daemons run comes from) in the external-service catalogue.",
  contributions: [ExternalService(kernelOrgMirrorsService)],
} satisfies MachinePluginDefinition;
