import { PERMISSION_ID_RE } from "./records";

/**
 * The text of `release_permission`'s answer, written by the tool and read
 * back by the transcript viewer, from this one place so the two cannot drift.
 * A text the reader does not recognise stays text.
 */
export type ReleaseGrantAnswer =
  /** `grantIds`: the grants (or waiting requests) the call closed; `after`: what holds now, in the permission's words. */
  | {
      kind: "released";
      permission: string;
      grantIds: readonly string[];
      after: string;
    }
  | { kind: "nothing"; permission: string };

export type ReadReleaseGrantAnswer =
  ReleaseGrantAnswer | { kind: "text"; text: string };

const RELEASED = /^Handed back (\S+): (pgr-\S+(?:, pgr-\S+)*)\. ([^]*)$/;
const NOTHING =
  /^You hold no (\S+) grant and no waiting request: nothing to hand back\.$/;

/**
 * What the per-permission tools `release_permission` replaced answered
 * (`release_main_write`, `release_box_window`, `release_account_write`): old
 * transcripts hold these texts. Never written any more, so this list is closed.
 */
const RETIRED: readonly {
  permission: string;
  after: string;
  nothing: string;
}[] = [
  {
    permission: "main.write",
    after: "Its token no longer writes to main.",
    nothing: "You hold no window and no waiting request: nothing to hand back.",
  },
  {
    permission: "box.window",
    after: "The box is told to close it.",
    nothing: "You hold no box window and no waiting request.",
  },
  {
    permission: "account.write",
    after: "Your worktree only reads the account again.",
    nothing:
      "You hold no account window and no waiting request: nothing to hand back.",
  },
];
const RETIRED_RELEASED = /^Handed back: (pgr-\S+(?:, pgr-\S+)*)\. ([^]*)$/;

function readRetiredAnswer(text: string): ReleaseGrantAnswer | null {
  const [, ids, after] = RETIRED_RELEASED.exec(text) ?? [];
  for (const retired of RETIRED) {
    const { permission } = retired;
    if (text === retired.nothing) return { kind: "nothing", permission };
    if (ids !== undefined && after === retired.after)
      return { kind: "released", permission, grantIds: ids.split(", "), after };
  }
  return null;
}

/** The answer of `release_permission({ permission })` that closed `grantIds` (none: nothing to hand back). `after`: the permission's sentence for what holds once closed. */
export function formatReleaseGrantAnswer(
  permission: string,
  grantIds: readonly string[],
  after: string,
): string {
  return grantIds.length === 0
    ? `You hold no ${permission} grant and no waiting request: nothing to hand back.`
    : `Handed back ${permission}: ${grantIds.join(", ")}. ${after}`;
}

export function readReleaseGrantAnswer(text: string): ReadReleaseGrantAnswer {
  const released = RELEASED.exec(text);
  if (
    released?.[1] !== undefined &&
    released[2] !== undefined &&
    released[3] !== undefined &&
    PERMISSION_ID_RE.test(released[1])
  )
    return {
      kind: "released",
      permission: released[1],
      grantIds: released[2].split(", "),
      after: released[3],
    };
  const nothing = NOTHING.exec(text);
  if (nothing?.[1] !== undefined && PERMISSION_ID_RE.test(nothing[1]))
    return { kind: "nothing", permission: nothing[1] };
  return readRetiredAnswer(text) ?? { kind: "text", text };
}
