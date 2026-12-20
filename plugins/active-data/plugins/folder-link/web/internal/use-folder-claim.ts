import {
  claimPending,
  claimed,
  declined,
  type CodeClaim,
} from "@plugins/active-data/web";
import {
  computerDirPeek,
  computerPathKind,
} from "@plugins/infra/plugins/paths/plugins/file-systems/core";
import { useLive } from "@plugins/network/plugins/live/web";
import { useFileLinksWorkspace } from "@plugins/primitives/plugins/file-links/web";
import { folderCandidate, holdsName } from "./candidate";

/**
 * The semantic gate for `` `~/Downloads/showcase/` ``: is the path a folder of
 * the computer's disk? A path an agent writes names a folder of the computer
 * it runs on; claimed only when it is one, with its resolved absolute path
 * (`~` expanded, no trailing slash) as the value.
 *
 * Asked in two steps, so text that only looks like a path is never stat'ed:
 *
 * 1. **The folder it starts from** (`/`, `~`, or for a relative path the
 *    checkout the content's host declared — `FileLinksWorkspaceProvider`'s
 *    `root`; with none it declines) is peeked: one read of its child names,
 *    shared by every chip starting there. A first segment that folder does not
 *    hold settles the claim — `/about/tips` (a website route), `/compact` (a
 *    slash command), `origin/main` (a git ref), `@equin/pg-client` (a package)
 *    are not on this disk, and asking a stat of each answered a `missing`
 *    refusal per chip per mount (~150 a day, task-1796593519-e7mn6c).
 * 2. Only a path whose first segment is there is asked what it is
 *    (`files.computer.kind`) — never its stat, whose modified time a busy
 *    folder's entries move: a `/tmp` chip pushed ~1,000–1,350 stats an hour
 *    (report-1797256800-uj52eb).
 *
 * Every refusal and an unavailable machine are SETTLED declines, never
 * pending: pending stops the chain (see `CodeClaim`).
 */
export function useFolderClaim(text: string): CodeClaim<string> {
  const root = useFileLinksWorkspace()?.root;
  const candidate = folderCandidate(text, root);
  const peek = useLive(
    computerDirPeek,
    candidate?.head == null ? null : { path: candidate.base },
  );
  const firstStepThere =
    candidate === null
      ? false
      : candidate.head === null
        ? true
        : peek.status === "ready" &&
          (peek.data.kind !== "ok" ||
            holdsName(peek.data.children, candidate.head));
  const what = useLive(
    computerPathKind,
    firstStepThere && candidate !== null ? { path: candidate.path } : null,
  );
  if (candidate === null) return declined("a relative path with no checkout");
  if (candidate.head !== null) {
    switch (peek.status) {
      case "loading":
        return claimPending();
      case "unavailable":
        return declined(peek.message);
      case "error":
        return declined(`path lookup unavailable: ${peek.error.message}`);
      case "ready":
        if (!firstStepThere) {
          return declined(`no "${candidate.head}" in ${candidate.base}`);
        }
    }
  }
  switch (what.status) {
    case "loading":
      return claimPending();
    case "unavailable":
      return declined(what.message);
    case "error":
      return declined(`path lookup unavailable: ${what.error.message}`);
    case "ready":
      return what.data.kind === "dir"
        ? claimed(what.data.path)
        : declined(`not a folder: ${what.data.kind}`);
  }
}
