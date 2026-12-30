import type { RowFocus } from "@plugins/primitives/plugins/css/plugins/row/web";
import { useState, type RefCallback } from "react";

/**
 * Focus for a list of section headers drawn in one loop (a grouped table's
 * `DataTableGroup`s): `ref(key)` goes on the header's `focusRef`, and
 * `focus(key)` moves focus onto that header's toggle — the table's
 * `focusHeader`, where focus falls when the section's focused row folds away.
 * Both are stable per key, so a header never re-attaches its ref per render.
 */
export interface SectionHeaderFocus {
  ref(key: string): RefCallback<RowFocus>;
  focus(key: string): () => void;
  /**
   * The header of `key` is about to be replaced by another element (it moves
   * between a band and the margin): the next one to attach takes focus.
   */
  follow(key: string): void;
}

export function useSectionHeaderFocus(): SectionHeaderFocus {
  const [focus] = useState(createSectionHeaderFocus);
  return focus;
}

function createSectionHeaderFocus(): SectionHeaderFocus {
  const held = new Map<string, RowFocus>();
  const refs = new Map<string, RefCallback<RowFocus>>();
  const focuses = new Map<string, () => void>();
  let following: string | null = null;
  return {
    ref(key) {
      let ref = refs.get(key);
      if (ref === undefined) {
        ref = (handle) => {
          if (handle === null) return;
          held.set(key, handle);
          if (following === key) {
            following = null;
            handle.focus({ reveal: false });
          }
          return () => {
            if (held.get(key) === handle) held.delete(key);
          };
        };
        refs.set(key, ref);
      }
      return ref;
    },
    focus(key) {
      let focus = focuses.get(key);
      if (focus === undefined) {
        focus = () => held.get(key)?.focus({ reveal: false });
        focuses.set(key, focus);
      }
      return focus;
    },
    follow(key) {
      following = key;
    },
  };
}
