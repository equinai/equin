import { useMemo } from "react";
import { z } from "zod";
import {
  defineKept,
  useKept,
} from "@plugins/primitives/plugins/kept-state/web";
import {
  foldResource,
  ResourceErrorInline,
  useCombinedResources,
  type ResourceResult,
  type ResourceUnavailable,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import { useClockParam, useLive } from "@plugins/network/plugins/live/web";
import { useOpenPane } from "@plugins/primitives/plugins/pane/web";
import type { Conversation as ConversationRecord } from "@plugins/tasks/plugins/tasks-core/core";
import { useConversationTitleBySlug } from "@plugins/conversations/web";
import { opDetailPane } from "@plugins/debug/plugins/profiling/plugins/ops/web";
import {
  USUAL_DURATIONS_TODAY,
  usualDurations,
} from "@plugins/debug/plugins/profiling/plugins/op-log/plugins/op-store/core";
import { runningJobs } from "@plugins/infra/plugins/jobs/plugins/supervised-job/plugins/running/core";
import { useSleepNowForFold } from "@plugins/infra/plugins/host/plugins/machine-sleep/web";
import { useNow } from "@plugins/primitives/plugins/relative-time/web";
import type { Clocks } from "../internal/activity";
import { opsOfSlug } from "../internal/op-lines";
import { readsAsWorking, useAllOpsInFlight } from "../internal/use-worktree-op";
import { useConversationOpSlug } from "../internal/conversation-op-slug";
import { ActivityPanel } from "./activity-panel";

/** Whether the panel lists every activity: view state of its pane. */
const keptExpanded = defineKept({
  owner: "op-status.expanded",
  tier: "view",
  schema: z.boolean(),
});

/**
 * A read the panel can do without: its value once known, `null` until then (or
 * where it cannot be had). The panel then leaves out what the value would tell
 * — an estimate, the background jobs — and claims nothing in its place; a read
 * that FAILED says so beside the head (`ReadFailures`).
 */
function known<T>(read: ResourceResult<T> | ResourceUnavailable): T | null {
  return foldResource(read, {
    ready: (value): T | null => value,
    loading: () => null,
    error: () => null,
    unavailable: () => null,
  });
}

/**
 * The activity panel above the prompt input, drawn while the conversation has
 * an op in flight: that op on top, and every activity on the machine under it.
 */
export function OpStatusBanner({
  conversation,
}: {
  conversation: ConversationRecord;
}) {
  // The host's in-flight ops and the op slug this conversation's ops are filed
  // under (its checkout's basename, or a repo conversation's project-runner
  // slug), as one read: neither known yet → the panel is not drawn yet.
  const ops = useAllOpsInFlight();
  const slug = useConversationOpSlug(conversation.id);
  const result = useCombinedResources({ ops, slug });

  // The settled read, else null: every other state is drawn below on its own
  // (loading / unavailable: nothing; error: the inline error).
  const ready = foldResource(result, {
    ready: (d) => d,
    loading: () => null,
    error: () => null,
    unavailable: () => null,
  });
  if (result.status === "error")
    return (
      <ResourceErrorInline
        variant="inline"
        subject="the in-flight ops"
        error={result.error}
        refetch={result.refetch}
      />
    );
  // Not known yet; no computer behind this app (the in-browser demo), so no
  // ops on it to show; or a conversation with no workspace row, which has no
  // ops of its own. The panel is optional chrome: it draws nothing.
  if (ready === null || ready.slug === null) return null;
  const ownOp = opsOfSlug(ready.ops.filter(readsAsWorking), ready.slug)[0];
  if (ownOp === undefined) return null;
  return <LivePanel ops={ready.ops} selfSlug={ready.slug} ownOp={ownOp} />;
}

/** The panel's optional reads that failed, each a retry icon; none, nothing. */
function ReadFailures({
  reads,
}: {
  reads: Record<string, ResourceResult<unknown> | ResourceUnavailable>;
}) {
  return Object.entries(reads).map(([subject, read]) =>
    read.status === "error" ? (
      <ResourceErrorInline
        key={subject}
        variant="icon"
        subject={subject}
        error={read.error}
        refetch={read.refetch}
      />
    ) : null,
  );
}

/** The panel with the reads only an open one needs, and its ticking clock. */
function LivePanel({
  ops,
  selfSlug,
  ownOp,
}: Pick<Parameters<typeof ActivityPanel>[0], "ops" | "selfSlug" | "ownOp">) {
  const jobs = useLive(runningJobs);
  const usual = useLive(usualDurations, {
    today: useClockParam(USUAL_DURATIONS_TODAY),
  });
  const titleBySlug = useConversationTitleBySlug();
  const openPane = useOpenPane();
  const [expanded, setExpanded] = useKept(keptExpanded, false);
  // A presentational 1 s ticker for the clocks; the op state itself is pushed,
  // and so is the machine's sleep clock (it changes only on a wake).
  const now = useNow(1000);
  const sleepNow = useSleepNowForFold();
  const clocks = useMemo<Clocks>(() => ({ now, sleepNow }), [now, sleepNow]);
  return (
    <ActivityPanel
      ops={ops}
      jobs={known(jobs)}
      usual={known(usual)}
      titleBySlug={titleBySlug}
      selfSlug={selfSlug}
      ownOp={ownOp}
      clocks={clocks}
      notice={
        <ReadFailures
          reads={{
            "the background work": jobs,
            "the usual durations": usual,
          }}
        />
      }
      expanded={expanded}
      onExpandedChange={setExpanded}
      // Every op has a detail pane — in flight included — with its wait
      // timeline and step breakdown.
      openOp={(opId) => openPane.to(opDetailPane, { opId }, { mode: "push" })}
    />
  );
}
