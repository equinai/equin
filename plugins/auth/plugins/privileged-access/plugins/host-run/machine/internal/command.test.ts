import { describe, expect, test } from "bun:test";
import { COMMAND_MAX, commandRefusal } from "./command";

describe("commandRefusal", () => {
  test("an ordinary command passes, several lines and accents included", () => {
    for (const ok of [
      "ps aux | head",
      "if true; then\n\techo 'déjà vu 日本 🎉'\nfi",
      "sudo -n true",
      "git log --grep push",
      "echo './equin pushes'",
    ])
      expect(commandRefusal(ok)).toBeNull();
  });
  test("a character the user would not see is refused, and named", () => {
    for (const [c, name] of [
      ["\u202e", "U+202E"],
      ["\u200b", "U+200B"],
      ["\u001b", "U+001B"],
      ["\r", "U+000D"],
      ["\u2028", "U+2028"],
      ["\u{e0041}", "U+E0041"],
    ] as const)
      expect(commandRefusal(`echo ${c}a`)).toContain(name);
  });
  test("what could not work is refused before the user is asked", () => {
    expect(commandRefusal("cd /x && sudo rm y")).toContain("password");
    expect(commandRefusal("git -C x push origin main")).toContain("push");
    expect(commandRefusal("cd x; ./equin push -m a")).toContain("push");
    expect(commandRefusal(" \n")).toContain("empty");
    expect(commandRefusal("a".repeat(COMMAND_MAX + 1))).toContain("at most");
  });
});
