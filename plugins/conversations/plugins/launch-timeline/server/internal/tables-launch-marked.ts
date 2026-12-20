import { text } from "drizzle-orm/pg-core";
import { defineTriggerEvent } from "@plugins/infra/plugins/events/server";
import type { LaunchInstant } from "../../core";

/**
 * What `conversations.launchMarked` carries: WHICH launch reached WHICH
 * instant — a wake-up, never the answer. The record stays the authority; a
 * subscriber re-reads it.
 */
export interface LaunchMarkedPayload {
  conversationId: string;
  instant: LaunchInstant;
  [key: string]: unknown;
}

/**
 * "Launch C reached instant I": emitted in the backend once the mark
 * landed — the agent's phases (`agent-started` … `first-message`) by the sdk
 * runtime's consumer as it writes them (first-wins: a replayed events file
 * emits nothing), the checkout's end (`prepare-ended`) by the prepare job's
 * `onEnded` once its child's run ended well (`announceCheckoutEnded`; the
 * child itself never emits — see there). The slow-launch judge subscribes.
 */
export const { event: launchMarked, table: _launchMarkedTriggers } =
  defineTriggerEvent<LaunchMarkedPayload>({
    name: "conversations.launchMarked",
    filters: {
      conversationId: text("conversation_id"),
      instant: text("instant"),
    },
  });
