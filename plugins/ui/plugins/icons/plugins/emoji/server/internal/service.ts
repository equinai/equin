import { defineExternalService } from "@plugins/integrations/plugins/billing/server";

/** jsDelivr's npm CDN, which serves the emojibase-data release the emoji mirror fetches on a cache miss. */
export const emojibaseService = defineExternalService({
  id: "emojibase-cdn",
  provider: "jsdelivr",
  account: "anonymous",
  hosts: ["cdn.jsdelivr.net"],
  consoleUrl: "https://www.jsdelivr.com/package/npm/emojibase-data",
  cost: {
    free: "jsDelivr serves npm packages' files anonymously: no account, no key, nothing billed.",
  },
  limits: {
    none: "jsDelivr publishes no per-client limit on npm files; the mirror downloads each of its two files once, then serves them from its cache.",
  },
});
