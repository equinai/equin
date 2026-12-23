import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";

export {
  refreshCheckoutIndex,
  refreshIndexIfUntrusted,
  type IndexTrust,
  type CheckoutTier,
} from "./internal/refresh";

export { IgnoreFiles, type IgnoreFilesReader } from "./internal/ignore-files";

export default {
  description:
    "Keep a checkout's index able to vouch for its files: refreshCheckoutIndex (git status on a private copy of the index — stat data refreshed, untracked cache filled — published by private-index's compare-and-swap) and refreshIndexIfUntrusted (the same, only when git could not trust the index: it holds racily-clean entries, which every git status / git diff <rev> re-hashes, or an untracked cache git would not use — empty, or made before an ignore file changed — so every git status re-reads every directory; both last until the index is written, since no read of ours may write it).",
} satisfies ServerPluginDefinition;
