import { defineSlot } from "@plugins/framework/plugins/web-sdk/core";
import type { LiveValue } from "@plugins/network/plugins/live/core";
import type { PageService } from "@plugins/integrations/plugins/billing/core";

/**
 * A page input (`pageInput`, core): a value of the PAGE's own server that a
 * page rendering a browser host may hand it — read by the page's chrome
 * outside the host's scope, never by the host's code. Declared by the plugin
 * that owns the value, for a value the real app already sends that page
 * (the Maps browser key). The host keeps it in memory only.
 */
export interface HostInputSupply {
  /** The live value the page reads (on its own transport) and hands over, by its key. */
  value: LiveValue<unknown>;
}

export const HostInputs = {
  Supply: defineSlot<HostInputSupply>({ docLabel: (p) => p.value.key }),
};

/**
 * A third-party service a plugin's code loads from in the page (a map's script
 * and tiles, an instrument's samples): the one exception to a browser host's
 * "no request leaves the browser" — never the page's own server. Named as the
 * declared service itself (`integrations/billing`: `declareBrowserService`,
 * or an http service's `externalServiceSpec`), so its hosts are the
 * catalogue's, never a second list. The build reads every contribution's
 * service from the list catalog into each browser host's `externalHosts`
 * (and refuses a service the catalogue does not list), which the demo's
 * no-leak e2e holds every off-origin request to.
 */
export interface ExternalHostsDeclaration {
  /** The declared service the page reaches: its hosts are the ones allowed. */
  service: PageService;
  /** Why the plugin reaches it. */
  reason: string;
}

export const ExternalHosts = {
  Declare: defineSlot<ExternalHostsDeclaration>({
    docLabel: (p) => p.service.id,
  }),
};
