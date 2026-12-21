import type { JsonlEvent } from "@plugins/conversations/plugins/transcript-source/core";

/**
 * The event renderer's dispatch key: the event's kind — except a line the
 * parser does not know (`kind: "unknown"`), keyed `unknown:<line type>`, so
 * whatever reads the key of a row nothing draws (the missing-renderer report,
 * the add-a-renderer action) names the line, not the parser's fallback. Such a
 * line is taught to the transcript parser (transcript-source), never matched
 * here.
 */
export type EventRendererKey =
  Exclude<JsonlEvent["kind"], "unknown"> | `unknown:${string}`;

export function eventRendererKey(event: JsonlEvent): EventRendererKey {
  return event.kind === "unknown" ? `unknown:${event.type}` : event.kind;
}
