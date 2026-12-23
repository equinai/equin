/**
 * `box run --stdin`: a tier-3 command that reads what the caller piped in.
 *
 * The gate on the box journals a command, never its stdin. So the command
 * that is sent carries the input's sha256 and runs the caller's own only once
 * the bytes that arrived hash to it: the journal entry names exactly which
 * input was used (as `box enroll` does for its script).
 */
import { createHash } from "node:crypto";
import type { BoxTier } from "@plugins/apps/plugins/deploy/plugins/box-access/server";

/** Why `--stdin` cannot be used here, or null. Judged before stdin is read. */
export function stdinRefusal(
  tier: BoxTier,
  command: string,
  isTTY: boolean,
): string | null {
  if (tier !== 3)
    return `--stdin is for --tier 3 only (root, inside a window the user approved): a tier-${tier} command gets no input.`;
  // The box refuses a blank command, but would not see one inside the script.
  if (command.trim() === "") return "the command is empty.";
  if (isTTY)
    return "--stdin forwards piped input, and stdin is a terminal: pipe the file in (./equin box run --tier 3 --stdin … < file).";
  return null;
}

/** `value` as one single-quoted bash word. */
function quoted(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

/**
 * The script to send in place of `command`: it holds the input in a root-only
 * file, runs nothing unless its sha256 is `input`'s, and then runs `command`
 * with that file as its stdin. The file is unlinked before `command` starts,
 * so a command killed at the time limit leaves nothing behind (only a SIGKILL while the
 * input still arrives leaves the partial file in /var/tmp).
 */
export function verifiedInputCommand(
  command: string,
  input: Uint8Array,
): string {
  const sha = createHash("sha256").update(input).digest("hex");
  return `f="$(mktemp "\${TMPDIR:-/var/tmp}/equin-box-input.XXXXXXXX")" || exit 1
trap 'rm -f "$f"' EXIT
cat >"$f" || exit 1
if [ "$(sha256sum <"$f" | cut -d' ' -f1)" != ${sha} ]; then
  echo "box run: the input that arrived is not the one sent (sha256 ${sha}); the command did not run" >&2
  exit 1
fi
exec <"$f" || exit 1
rm -f "$f"
exec bash -c -- ${quoted(command)}
`;
}
