import { z } from "zod";

/**
 * The one field of Claude Code's `sandbox_instructions` attachment: the text
 * telling the agent how its Bash commands are sandboxed (what they may read,
 * write and reach). Claude Code owns the shape: a field it adds later is not
 * drawn, and a missing text is a loud error rather than a blank row.
 */
const SandboxInstructionsSchema = z.object({
  content: z.string().trim().min(1),
});

/** The text of a `sandbox_instructions` attachment; throws when it has none. */
export function readSandboxInstructions(attachment: unknown): string {
  const parsed = SandboxInstructionsSchema.safeParse(attachment);
  if (!parsed.success) {
    throw new Error(
      `sandbox_instructions attachment does not read: ${parsed.error.message}`,
    );
  }
  return parsed.data.content;
}
