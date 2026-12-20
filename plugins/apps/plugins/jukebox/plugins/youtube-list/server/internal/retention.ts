import { defineRetention } from "@plugins/infra/plugins/retention/server";
import { _jukeboxYoutubeLists } from "./tables";

/**
 * A list's answer is only worth keeping while someone is saving from it: a
 * week covers coming back to the same album. A read still running has no
 * `finished_at` and is never swept.
 */
export const youtubeListRetention = defineRetention({
  table: _jukeboxYoutubeLists,
  column: "finishedAt",
  ttlDays: 7,
  perWorktree: true,
});
