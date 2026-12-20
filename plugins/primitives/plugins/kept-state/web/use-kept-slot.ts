import { useLayoutEffect, useMemo, useRef } from "react";
import {
  useStore,
  type Store,
} from "@plugins/primitives/plugins/dom/plugins/web-storage/web";
import { viewPoolStore, type KeptView } from "./define-kept";
import { clearDraft, readDraft, writeDraft } from "./draft-storage";
import { onPlaceForgotten, useKeepScope, viewEntryId } from "./keep-scope";

/**
 * One entry of view state, read and written with no React state: what
 * {@link useKeptSlot} hands out.
 */
export interface KeptSlot<T> {
  /** The stored value, or `null` (absent, expired, or not this schema's). */
  read(): T | null;
  /** Store `value` now (not batched to the frame). */
  write(value: T): void;
  clear(): void;
}

/**
 * The render-free twin of `useKept` for **view** state written at input
 * frequency (a scroll offset, a caret): the entry of `kept` under the
 * ambient `KeepScope` and `key`, as `read` / `write` / `clear` — the same
 * pooled store, the same id, so `forgetKeepScope` drops it with its place.
 * A write is immediate and renders nothing; the caller paces its own writes
 * (a debounce) and flushes on `pagehide`.
 *
 * Once the place is closed (`forgetKeepScope`) a write stores nothing: a
 * caller that saves as it unmounts (the close's own unmount) would otherwise
 * put back the entry the close just dropped. The place opened again (Back to
 * a closed pane) mounts its callers anew, and they write again.
 *
 * `null` where `useKept` would hold the state in memory only: outside every
 * `KeepScope`, or with a `null` key. Stable while place, owner and key are.
 */
export function useKeptSlot<T>(
  kept: KeptView<T>,
  key: string | null,
): KeptSlot<T> | null {
  if (key === "")
    throw new Error(`useKeptSlot: view owner "${kept.owner}" got an empty key`);
  const store = useStore(viewPoolStore()) as Store<unknown>;
  const path = useKeepScope();
  const closed = useRef(false);
  useLayoutEffect(() => {
    closed.current = false;
    if (path === null) return;
    return onPlaceForgotten(path, () => {
      closed.current = true;
    });
  }, [path]);
  return useMemo(() => {
    if (path === null || key === null) return null;
    const id = viewEntryId(path, kept.owner, key);
    const scope = { scope: id };
    return {
      read: () => {
        const stored = readDraft(store, scope);
        if (stored === null) return null;
        // Best effort, as `useKept`: another build's entry is not restored.
        const parsed = kept.schema.safeParse(stored);
        return parsed.success ? parsed.data : null;
      },
      write: (value) => {
        if (!closed.current) writeDraft(store, value, scope);
      },
      clear: () => clearDraft(store, scope),
    };
  }, [store, path, kept, key]);
}
