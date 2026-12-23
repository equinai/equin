import { describe, expect, test } from "bun:test";
import { readSandboxInstructions } from "./read";

/** As Claude Code 2.1.354 wrote it (conv-1797878583-flc6vr), the text cut. */
const SANDBOX = {
  type: "sandbox_instructions",
  content:
    "## Bash command sandbox\nBy default, Bash commands run inside an OS-level sandbox (macOS Seatbelt).",
};

describe("readSandboxInstructions", () => {
  test("reads the text", () => {
    expect(readSandboxInstructions(SANDBOX)).toBe(SANDBOX.content);
  });

  test("a missing or blank text throws", () => {
    for (const bad of [
      { type: "sandbox_instructions" },
      { ...SANDBOX, content: " \n" },
    ]) {
      expect(() => readSandboxInstructions(bad)).toThrow(
        /sandbox_instructions attachment does not read/,
      );
    }
  });
});
