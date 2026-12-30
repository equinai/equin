import type { MachinePluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { installEgressAudit } from "./internal/audit";

export default {
  description:
    "The egress audit, desktop-only — the guarantee that the backend calls no third party the external-service catalogue does not account for (billing:no-undeclared-host is the static convenience): at boot it wraps the backend's fetch so every outbound call is judged against the catalogue. A call to a host no service declares, or to a paid service's host around its metered client, is refused (EgressRefusedError thrown from fetch, nothing sent) and files egress-undeclared-host / egress-bypass (once per host and caller). A raw call to a free declared host goes through and files egress-raw (once per host and caller: the census before those are refused too), and its provider refusal (429, or a 403 naming a rate or quota limit) files billing-refused for that service. A safeFetch call (a URL that came from content: a mail's image, a pasted link) to a free declared host goes through unreported, one to a paid service's host is refused as an SsrfError, and reports name safeFetch's caller — a client records its own calls' refusals.",
  onReadyBlocking: () => {
    installEgressAudit();
  },
} satisfies MachinePluginDefinition;
