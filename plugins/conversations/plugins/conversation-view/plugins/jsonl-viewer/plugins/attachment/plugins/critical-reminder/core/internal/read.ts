import { z } from "zod";

/**
 * The fields of Claude Code's `critical_system_reminder` attachment the
 * transcript draws: the instruction it gave the agent as a system message, and
 * `slowTurn`, set when a slow command is what triggered it. Only that trigger
 * has been seen, and it is a flag, so a reminder without it is one with another
 * trigger. Claude Code owns the shape: a field it adds later is not drawn, and
 * a missing text is a loud error rather than a blank row.
 */
const CriticalReminderSchema = z.object({
  content: z.string().trim().min(1),
  slowTurn: z.boolean().optional(),
});

export interface CriticalReminder {
  /** What the agent was told. */
  text: string;
  /** What triggered it, in words; null when the attachment names no trigger. */
  trigger: string | null;
}

/** Read a `critical_system_reminder` attachment; throws when it has no text. */
export function readCriticalReminder(attachment: unknown): CriticalReminder {
  const parsed = CriticalReminderSchema.safeParse(attachment);
  if (!parsed.success) {
    throw new Error(
      `critical_system_reminder attachment does not read: ${parsed.error.message}`,
    );
  }
  const { content, slowTurn } = parsed.data;
  return { text: content, trigger: slowTurn ? "slow command" : null };
}
