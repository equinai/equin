import { z } from "zod";
import { defineJob } from "@plugins/infra/plugins/jobs/server";
import { getConfig } from "@plugins/config_v2/server";
import { recordSlowOp } from "@plugins/debug/plugins/slow-ops/server";
import {
  claimLaunchCheck,
  readLaunch,
} from "@plugins/conversations/plugins/launch-timeline/server";
import {
  JUDGED_INSTANTS,
  judgeLaunch,
  LAUNCH_INSTANT_IDS,
  readyChecks,
} from "@plugins/conversations/plugins/launch-timeline/core";
import { slowLaunchConfig } from "../../core";
import { launchSlowOp } from "./slow-op";

/**
 * Judges one launch as a mark that can complete a check lands
 * (`launchMarked`: the prompt typed, the first token, the checkout's end —
 * they land in any order): every check the record now holds everything for,
 * against its budget. A check over budget is claimed on the record first
 * (`claimLaunchCheck`, first-wins), so the two marks that can complete it —
 * or a replayed announcement — file it once.
 */
export const judgeLaunchJob = defineJob({
  name: "conversations.judge-launch",
  description:
    "Judges an agent launch that reached its first token or its setup's end against the launch budgets (slow-launch config) and files a slow-op report when it went over.",
  hold: "instant",
  input: z.object({
    conversationId: z.string(),
    instant: z.enum(LAUNCH_INSTANT_IDS),
  }),
  event: z
    .object({ conversationId: z.string(), instant: z.string() })
    .passthrough(),
  // Only the marks that can complete a check reach a run.
  when: (event) =>
    JUDGED_INSTANTS.has(z.enum(LAUNCH_INSTANT_IDS).parse(event.instant)),
  dedup: { key: (input) => `${input.conversationId}:${input.instant}` },
  run: async ({ input }) => {
    const launch = await readLaunch(input.conversationId);
    // The mark that woke this run landed on the record: it exists.
    if (launch === undefined)
      throw new Error(
        `conversations.judge-launch: ${input.conversationId} reached ${input.instant} but has no launch record`,
      );
    const budgets = getConfig(slowLaunchConfig);
    for (const check of readyChecks(launch)) {
      const item = launchSlowOp(
        input.conversationId,
        launch.checkoutSource,
        judgeLaunch(launch, check),
        budgets,
      );
      if (item === null) continue;
      if (await claimLaunchCheck(input.conversationId, check))
        await recordSlowOp(item);
    }
  },
});
