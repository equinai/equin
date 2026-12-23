import { z } from "zod";

/**
 * The fields of Claude Code's `task_status` attachment the transcript draws:
 * the state of a background task, told to the agent again after a compaction
 * dropped its launch from the context. Only shell commands (`local_bash`) have
 * been seen; they also carry the command itself, which `description` may cut.
 * Claude Code owns the shape: a field it adds later is not drawn, and a missing
 * one drawn here is a loud error rather than a blank row.
 */
const TaskStatusSchema = z.object({
  taskType: z.string().trim().min(1),
  description: z.string().trim().min(1),
  status: z.string().trim().min(1),
  deltaSummary: z.string().nullish(),
  outputFilePath: z.string().nullish(),
  shell: z.object({ command: z.string().trim().min(1) }).nullish(),
});

export interface TaskStatusNote {
  /** What kind of task it is, in words. */
  kind: string;
  /** Its state, in words: `running`, `completed`… */
  status: string;
  /** What it does, for one line. */
  description: string;
  /** The same in full: a shell's command, else the description. */
  detail: string;
  /** What it did since the agent last heard of it; null when not said. */
  progress: string | null;
  /** The file its output goes to; null when not said. */
  outputPath: string | null;
}

/** Read a `task_status` attachment; throws when it lacks a field drawn. */
export function readTaskStatus(attachment: unknown): TaskStatusNote {
  const parsed = TaskStatusSchema.safeParse(attachment);
  if (!parsed.success) {
    throw new Error(
      `task_status attachment does not read: ${parsed.error.message}`,
    );
  }
  const { taskType, status, description, deltaSummary, outputFilePath, shell } =
    parsed.data;
  return {
    kind: taskType === "local_bash" ? "Background command" : "Background task",
    status: status.replaceAll("_", " "),
    description,
    detail: shell?.command ?? description,
    progress: deltaSummary?.trim() || null,
    outputPath: outputFilePath || null,
  };
}
