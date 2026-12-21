/**
 * The one reading of "which Bun does this checkout run on": the re-exec every
 * `./equin` command makes (`../cli/locked-bun.ts`) and the test digest (a
 * verdict is keyed by the Bun its checkout pins, `test/plugins/digest`) both
 * read it here, so a lock the re-exec does not honour is one the digest does
 * not key by either. No imports: the bootstrap's closure must stay npm-free.
 */
/** The one exact bun release `mise.lock` records, or null when it does not. */
export function lockedBunVersion(lockText: string): string | null {
  const versions: string[] = [];
  let inBun = false;
  for (const line of lockText.split("\n")) {
    if (line.startsWith("[")) {
      inBun = /^\[\[tools\.bun\]\]\s*$/.test(line);
      continue;
    }
    const version = inBun ? /^version\s*=\s*"([^"]*)"/.exec(line)?.[1] : null;
    if (version) versions.push(version);
  }
  const [only] = versions;
  return versions.length === 1 &&
    only !== undefined &&
    /^\d+\.\d+\.\d+$/.test(only)
    ? only
    : null;
}
