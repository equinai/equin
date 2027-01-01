/** The longest command one request carries: the user reads all of it. */
export const COMMAND_MAX = 8_000;

/**
 * Characters that make the text shown differ from the text run: controls
 * (but newline and tab), and every invisible or direction-changing one.
 */
const UNSHOWN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

/** The first character of `text` the user would not see, as `U+202E`; null when there is none. */
function unshownCharacter(text: string): string | null {
  for (const [c] of text.matchAll(UNSHOWN))
    if (c !== "\n" && c !== "\t")
      return `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`;
  return null;
}

/** What starts a word of a command: its beginning, or a shell separator. */
const START = String.raw`(?:^|[\s;&|(\`])`;
const SUDO = new RegExp(String.raw`${START}sudo\s+(?!-n\b)`);
const PUSH = new RegExp(
  String.raw`${START}(?:git(?:\s+-[cC]\s+\S+|\s+-\S+)*\s+push\b|\./equin\s+push\b)`,
);

/**
 * Why `command` is not worth the user's time, or null. Only the first is a
 * safety rule (what is approved must be what is seen); the others spare a
 * request that could not work, and a command spelled otherwise passes them:
 * the user reading it is the check.
 */
export function commandRefusal(command: string): string | null {
  if (command.trim() === "") return "the command is empty.";
  if (command.length > COMMAND_MAX)
    return `the command is ${command.length} characters and the user must read all of it: at most ${COMMAND_MAX}. Put the steps in a script of your workspace only if the command shown still says what will happen.`;
  const unshown = unshownCharacter(command);
  if (unshown !== null)
    return `the command holds a character the user would not see (${unshown}). Write it as an escape.`;
  if (SUDO.test(command))
    return "sudo asks for the user's password, and nobody can type it there. Say in your message what needs root and why.";
  if (PUSH.test(command))
    return "a push goes through ./equin push in your own shell, once the user told you to push.";
  return null;
}
