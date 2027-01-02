import { useMemo } from "react";
import {
  collectKeyEntries,
  keyFinder,
  type KeySignature,
} from "@plugins/apps/plugins/sonata/plugins/score/core";
import { useCursorSelector } from "./cursor-store";
import { useSession } from "./session";

/**
 * The key in force at the playhead, `undefined` for a song without one. Before
 * its first key (the lead-in, a pickup) it is that first key. Re-renders only
 * when the key changes.
 */
export function useCurrentKey(): KeySignature | undefined {
  const { score } = useSession();
  const { keyAt, opening } = useMemo(
    () => ({
      keyAt: keyFinder(score),
      opening: collectKeyEntries(score)[0]?.key,
    }),
    [score],
  );
  return useCursorSelector((beat) => keyAt(beat) ?? opening, [keyAt, opening]);
}
