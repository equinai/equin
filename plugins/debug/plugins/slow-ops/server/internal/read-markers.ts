import { wallNow } from "@plugins/packages/plugins/deadline/core";
import { readChannelJson } from "@plugins/primitives/plugins/log-channels/plugins/log-files/server";
import {
  MAX_SLOW_OP_MARKERS,
  SlowOpMarkerSchema,
  type SlowOpMarker,
} from "../../core";

// Read this worktree's slow-op markers from its persisted `slow-op-markers`
// channel (logs/slow-op-markers.jsonl): envelope-unwrap + safeParse-drop via the
// log-channels primitive, then filter to the read window. Async: its reader is
// the health pane's live-value loader, which must never block the event loop.
export async function readSlowOpMarkers(
  worktree: string,
  windowMs: number,
): Promise<SlowOpMarker[]> {
  const cutoff = wallNow("lookback") - windowMs;
  const markers = await readChannelJson(
    worktree,
    "slow-op-markers",
    { last: MAX_SLOW_OP_MARKERS, since: cutoff },
    SlowOpMarkerSchema,
  );
  return markers.filter((m) => m.atTime.getTime() >= cutoff);
}
