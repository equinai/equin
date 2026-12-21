import { z } from "zod";
import { defineEndpoint } from "@plugins/infra/plugins/endpoints/core";

/** The supervisor event stream transcript rows with no renderer are sent to. */
export const MISSING_RENDERERS_STREAM = "missing-renderers";

/**
 * What kind of transcript row fell back to its generic view — one per
 * jsonl-viewer dispatch slot with a stand-in fallback (a closed list: the
 * stream's kinds, a route can narrow to some of them).
 */
export const MISSING_RENDERER_KINDS = ["tool", "event", "attachment"] as const;
export type MissingRendererKind = (typeof MISSING_RENDERER_KINDS)[number];

export const ReportMissingRendererBodySchema = z.object({
  kind: z.enum(MISSING_RENDERER_KINDS),
  /** The dispatch key nothing matched: a tool name, an event kind (`unknown:<line type>` for a line the parser does not know), an attachment subtype. */
  key: z.string().min(1).max(200),
  /** The conversation the row was seen in, when the transcript has one. */
  conversationId: z.string().min(1).nullable(),
});
export type ReportMissingRendererBody = z.infer<
  typeof ReportMissingRendererBodySchema
>;

/** Tell the supervisor the missing-renderers stream is routed to that a row fell back. */
export const reportMissingRenderer = defineEndpoint({
  route: "POST /api/missing-renderers",
  body: ReportMissingRendererBodySchema,
  needsMachine: { feature: "Sending missing renderers to a supervisor" },
});
