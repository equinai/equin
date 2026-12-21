import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { SiteTabs } from "@plugins/apps/plugins/deploy/plugins/deployments/web";
import { ServerDetail } from "@plugins/apps/plugins/deploy/plugins/servers/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import {
  AgentAccessTab,
  ServerAgentAccessSection,
  auditCommandPresentation,
} from "./components/agent-access-tab";

export { AgentAccessAuditList } from "./components/agent-access-tab";

export default {
  description:
    "Agent access tab of a site's page, and the same record as an Agent access section of a server's page (shut by default; how a server that hosts no site, enrolled with ./equin box enroll, is read): every command agents ran on the server's box — as the read-only account equin-inspect (tier 1) and inside the tier-2 / tier-3 windows the user opened with a passkey (equin-window: each command, its end, its site-sql queries, the gate's refusals) — read back from the box's own journal with the inspect key when the tab opens and on Refresh (no local copy) — a DataView newest first: started, command, tier, window (the grant's pgr- chip, opening its card in Settings → Permissions), conversation (a chip; this tab's own reads, no conversation and raw ssh named in words), outcome, written by, duration, output size; a By window view groups tier-2/3 commands by grant — under the server's name and when it was read; a typed sentence when the audit cannot be read (no pinned host key, no inspect key yet, SSH failing).",
  contributions: [
    SiteTabs.View({
      id: "agent-access",
      title: "Agent access",
      icon: symbol("terminal"),
      component: AgentAccessTab,
    }),
    // The same record on the server's page, read by server: a machine that
    // hosts no site (`./equin box enroll`) has no site tab to read it in.
    // Shut by default: its body reads the box over SSH (itself an audited
    // command), so it runs only when the user opens it.
    ServerDetail.Section({
      id: "agent-access",
      label: "Agent access",
      column: "main",
      icon: symbol("terminal"),
      component: ServerAgentAccessSection,
      useDefaultOpen: () => false,
    }),
    auditCommandPresentation,
  ],
} satisfies PluginDefinition;
