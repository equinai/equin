import { describe, expect, test } from "bun:test";
import { readTaskStatus } from "./read";

/** As Claude Code 2.1.354 wrote it (conv-1797886567-jrmnn2), the texts cut. */
const RUNNING_SHELL = {
  type: "task_status",
  taskId: "bk8xv1y7e",
  taskType: "local_bash",
  description: "./equin check type-check > tc.log… [+30 chars]",
  status: "running",
  deltaSummary: null,
  outputFilePath: "/private/tmp/tasks/bk8xv1y7e.output",
  shell: {
    command: "./equin check type-check > tc.log 2>&1; head -60 tc.log",
    kind: "bash",
    toolUseId: "toolu_01HRcJ3YVumWdyVSwvkz7Kdy",
  },
};

describe("readTaskStatus", () => {
  test("a shell: its state, and its whole command", () => {
    expect(readTaskStatus(RUNNING_SHELL)).toEqual({
      kind: "Background command",
      status: "running",
      description: RUNNING_SHELL.description,
      detail: RUNNING_SHELL.shell.command,
      progress: null,
      outputPath: RUNNING_SHELL.outputFilePath,
    });
  });

  test("another kind of task falls back to its description", () => {
    const { shell: _, ...other } = RUNNING_SHELL;
    const note = readTaskStatus({
      ...other,
      taskType: "local_agent",
      deltaSummary: "Read 3 files",
    });
    expect(note.kind).toBe("Background task");
    expect(note.detail).toBe(RUNNING_SHELL.description);
    expect(note.progress).toBe("Read 3 files");
  });

  test("a missing or blank drawn field throws", () => {
    for (const field of ["taskType", "description", "status"]) {
      for (const value of [undefined, " "]) {
        expect(() =>
          readTaskStatus({ ...RUNNING_SHELL, [field]: value }),
        ).toThrow(/task_status attachment does not read/);
      }
    }
  });
});
