import { z } from "zod";

/**
 * The fields of Claude Code's `thinking_drop` attachment the transcript draws:
 * on a model request, how many of the earlier turns' thinking blocks it sent
 * and how many it newly dropped from them, by reason (`prefix_mismatch` — the
 * history before them changed —, `other`, …). Claude Code owns the shape: the
 * reader reads only these, so a field it adds later is not drawn, and one it
 * removes is a loud error rather than a blank row.
 */
const ThinkingDropSchema = z.object({
  thinkingBlocksSent: z.number().int().nonnegative(),
  thinkingTurnsSent: z.number().int().nonnegative(),
  newlyDropped: z.object({
    blockCount: z.number().int().nonnegative(),
    turnCount: z.number().int().nonnegative(),
    reasonCounts: z.record(z.string(), z.number().int().nonnegative()),
  }),
});

export interface ThinkingDrop {
  /** Thinking blocks the request still sent. */
  blocksSent: number;
  /** Thinking blocks newly dropped from it, and over how many turns. */
  blocksDropped: number;
  turnsDropped: number;
  /** Why, most blocks first: each reason in words and its block count. */
  reasons: readonly { reason: string; blocks: number }[];
}

/** A reason as words: `prefix_mismatch` → `prefix mismatch`. */
function reasonWords(reason: string): string {
  return reason.replaceAll("_", " ");
}

/** Read a `thinking_drop` attachment; throws when it lacks a field drawn. */
export function readThinkingDrop(attachment: unknown): ThinkingDrop {
  const parsed = ThinkingDropSchema.safeParse(attachment);
  if (!parsed.success) {
    throw new Error(
      `thinking_drop attachment does not read: ${parsed.error.message}`,
    );
  }
  const { thinkingBlocksSent, newlyDropped } = parsed.data;
  return {
    blocksSent: thinkingBlocksSent,
    blocksDropped: newlyDropped.blockCount,
    turnsDropped: newlyDropped.turnCount,
    reasons: Object.entries(newlyDropped.reasonCounts)
      .filter(([, blocks]) => blocks > 0)
      .sort(([, a], [, b]) => b - a)
      .map(([reason, blocks]) => ({ reason: reasonWords(reason), blocks })),
  };
}
