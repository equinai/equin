import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";

export { foldDepSetup, useDepSetup } from "./internal/dep-setup";
export type { DepSetup, DepSetupSet } from "./internal/dep-setup";

export default {
  description:
    "A feature's opt-in setup of its optional dependencies, page side: useDepSetup(depIds, { sizeHint? }) reads them live from deps.states as one DepSetup state (loading / ready / absent with what is left to download and whether it is an update / installing / failed / unavailable) and gives install(), the user's opt-in that asks infra/deps to install and keep every one. foldDepSetup is the pure fold behind it.",
} satisfies PluginDefinition;
