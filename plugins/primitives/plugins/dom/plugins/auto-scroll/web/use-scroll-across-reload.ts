import { useLayoutEffect, useRef, useState } from "react";
import { z } from "zod";
import {
  defineKept,
  type KeptSlot,
} from "@plugins/primitives/plugins/kept-state/web";
import { generatesBox } from "@plugins/primitives/plugins/dom/plugins/box-presence/web";
import {
  claimKeptKey,
  claimSharedKey,
  markKept,
  watchFollower,
  type FollowerMark,
} from "./scroller-marks";

/**
 * How many live scrollers may carry one key. `one` (a name written for one
 * scroller): a second throws at its attach. `many` (a key shared by design, a
 * call site's — `<Scroll>`'s default keep): it keeps while one live scroller
 * carries it, nothing while a second does, and again once one is left
 * (`claimSharedKey`).
 */
export type KeptInstances = "one" | "many";

/**
 * Per shared key (`many`), the scroller that last carried it while its place
 * (a named content: a pane instance at one address) stayed mounted. A call site's instances
 * have nothing that tells them apart, at once or one after the other: a
 * scroller that mounts under a key another element carried in this same
 * mounted place is another instance (a card closed, the next one opened),
 * so it opens at its top and the old entry goes. The record is the place's
 * (`KeptScrollContent` holds it), so a place that unmounted and came back — a
 * pane returned to, a reload — has none, and its scroller restores (one
 * that leaves while its restore is still held is not recorded: the place is
 * still loading, and the scroller mounted next carries the restore on). A weak
 * reference: the record must not hold a removed scroller's DOM.
 */
export type KeptSuccession = Map<string, WeakRef<HTMLElement>>;

/**
 * Every kept scroller's last offset: view state (kept-state's view tier), one
 * entry per scroller under the place it renders in (the ambient `KeepScope`),
 * dropped with that place (`forgetKeepScope`) like the rest of its view state.
 *
 * An entry says nothing of who wrote it or when: a scroller restores whenever
 * its key has one. What tells a return from a fresh visit is the key alone —
 * a pane's place carries its instance uuid, so a newly opened pane has no
 * entry.
 */
export const scrollOffset = defineKept({
  owner: "auto-scroll.offset",
  tier: "view",
  schema: z.object({ top: z.number() }),
});

const SAVE_DEBOUNCE_MS = 150;

/**
 * The scroller's owner, as the keep needs it: the scroller it owns and its
 * offset mode. The keep is given the owner itself, never an element to look
 * one up by — so a keep of a scroller no owner holds has no spelling.
 */
export interface KeptScrollOwner {
  readonly scroller: HTMLElement;
  restore(px: number, options?: { onEnd?: () => void }): () => void;
}

/**
 * Keep a scroller's offset across every unmount of it — a reload of the page,
 * an unloaded tab shown again, a pane left and returned to (Back, a parent's
 * back button): the browser's own scroll restoration only knows the
 * document's scroller, never an inner one, and it gives up before async
 * content has arrived anyway.
 *
 * `owner` is the scroller's owner (the scroll owner is its one writer): the
 * keep runs inside the owner's room (`OwnedScrollRoom`), on the owner it
 * attached, so it never meets a scroller whose owner is gone. Before
 * (report-1797879151-elraud), `<Scroll>` ran it on its element and looked
 * the owner up: a render that swapped the scroller's element (a code
 * listing's `<pre>` for a `<div>`) while the keep re-ran for another reason
 * ran it on the element React had just replaced, whose owner had detached.
 * `key` names the scroller among the live ones (place, content, name),
 * stable across a reload, and `slot` is its entry of view state
 * (`undefined` / `null`: nothing is kept). The offset is saved as the
 * reader scrolls (trailing debounce), when the scroller unmounts and when
 * the page hides. When it opens with an entry under its key, this keep
 * hands the saved offset to the owner (`restore`, its offset mode — held as
 * content arrives, the browser's anchoring off, until the reader takes over)
 * and only saves. The owner attaches first (`OwnedScrollRoom` attaches it in
 * a child of its own, whose layout effect runs before this one), and on
 * unmount this keep leaves first. A scroller with no owner keeps nothing
 * (the unowned keep that wrote the offset itself went at stage 3,
 * task-1797538775-gp8lt5). A restore is a compensation, not a navigation: it
 * announces nothing.
 *
 * **Restored as the scroller opens, never after.** The key says what the
 * place shows, and it changes under a scroller that stays mounted: a filter
 * or a view is part of a pane's address. The reader is in that scroller, its
 * content is still there, and its position is the owner's; so a key change
 * only moves where the offset is saved (`openedRef`). Until 2026-12-31 it
 * restored the new key's entry: in Places, a tag picked, the tree scrolled
 * and the tag unpicked put back the offset the tree had at the pick
 * (task-1798712642-6o9lxj). A surface whose new address is other content
 * mounts another scroller for it (`key`), which opens, and restores.
 *
 * On a stick-to-bottom follower's scroller (`useStickyScroll`, always owned:
 * it is the owner's end mode) the follower decides. One that persists keeps
 * the reader's place itself: this keep stands down for good. One that does
 * not leaves the reload to this keep, which saves the offset only while the
 * follower is parked (following, it saves nothing: the reload opens at the
 * bottom, following) — so after a reload the follower joins the owner's held
 * offset and starts parked where the reader left it, until the reader asks
 * for the end. If this keep gives the hold up, the follower stays parked on
 * the row that shows.
 */
export function useScrollAcrossReload(
  owner: KeptScrollOwner | null,
  key: string | undefined,
  slot: KeptSlot<{ top: number }> | null,
  instances: KeptInstances = "one",
  succession?: KeptSuccession,
): void {
  const el = owner?.scroller ?? null;
  // A shared key (`many`): whether this scroller is its only live carrier,
  // so keeps under it. The carrying outlives the keeping (first effect); the
  // keeping follows it (second effect, in the same commit at attach — a
  // follower's mount restore counts on the keep being attached by then — and
  // again on each `turn`, bumped when the answer changes later).
  const aloneRef = useRef(false);
  const [turn, setTurn] = useState(0);
  // How the keeping stops at once when another carrier comes.
  const yieldKeyRef = useRef<(() => void) | null>(null);
  // The scroller this keep opened, and the key it was last kept under: under
  // another key it is the same scroller, still open. Null while it is
  // opening: not kept yet, or its restore still held (the page is loading,
  // and its address may settle meanwhile).
  const openedRef = useRef<{ owner: KeptScrollOwner; key: string } | null>(
    null,
  );

  useLayoutEffect(() => {
    if (!el || key === undefined || slot === null || instances === "one")
      return;
    const claim = claimSharedKey(el, key, (now) => {
      aloneRef.current = now;
      if (now) setTurn((n) => n + 1);
      else yieldKeyRef.current?.();
    });
    aloneRef.current = claim.keeps;
    // Rendered more than once at a time: no instance can be told apart, and
    // what was kept under the key describes none of them.
    if (!claim.keeps) slot.clear();
    return () => {
      claim.release();
      aloneRef.current = false;
    };
  }, [el, key, instances, slot]);

  useLayoutEffect(() => {
    if (owner === null || key === undefined || slot === null) return;
    if (instances === "many" && !aloneRef.current) return;
    const el = owner.scroller;
    // The offset is written by the scroller's owner alone: the saved offset
    // is handed to it (`restore`, the owner's offset mode) and this keep only
    // saves. The owner is attached: this runs in its room, after it.
    // `one`: throws when another live scroller keeps under this key (see
    // claimKeptKey). `many`: kept only while no other live scroller carries
    // it (the effect above).
    const release = instances === "one" ? claimKeptKey(el, key) : () => {};
    const unmark = markKept(el, key);
    // A shared key another element carried in this mounted place: this
    // scroller is another instance of the call site (see `KeptSuccession`),
    // and what was saved is not its own. The same element attaching again
    // (StrictMode, a `turn`) is still itself.
    const before = instances === "many" ? succession?.get(key) : undefined;
    if (before !== undefined && before.deref() !== el) slot.clear();
    const opened = openedRef.current;
    const rekeyed =
      opened !== null && opened.owner === owner && opened.key !== key;
    const saved = rekeyed ? null : slot.read();
    // The follower on this scroller, once it marked it (see watchFollower).
    let follower: FollowerMark | null = null;
    let target = saved !== null && saved.top > 0 ? saved.top : null;

    const save = () => {
      // Mid-restore the saved target stands as written: a remount while the
      // page is still loading must find it again.
      if (target !== null) return;
      // A scroller with no layout box (under `display: none` — a hidden tab
      // being unloaded) reads 0, which is not where the reader left it: keep
      // what was saved while it was shown.
      if (!generatesBox(el)) return;
      // Only a parked follower's offset is the reader's place: following, the
      // reload opens it at the bottom anyway (an offset saved would park it),
      // and driving, the reader's scroll has not settled yet.
      if (follower !== null && follower.stance() !== "parked") {
        slot.clear();
        return;
      }
      const top = el.scrollTop;
      if (top > 0) slot.write({ top });
      else slot.clear();
    };
    openedRef.current = target === null ? { owner, key } : null;
    let saveTimer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      if (saveTimer !== null) clearTimeout(saveTimer);
      saveTimer = null;
      save();
    };
    // Trailing-edge debounce, not a poll: a scroll emits events at input
    // frequency and each would otherwise be a storage write.
    const onScroll = () => {
      if (target !== null) return;
      // A follower's offset changes stance-first (its watcher saves then):
      // while it is not parked, its scrolls save nothing.
      if (follower !== null && follower.stance() !== "parked") return;
      if (saveTimer !== null) clearTimeout(saveTimer);
      saveTimer = setTimeout(flush, SAVE_DEBOUNCE_MS);
    };

    // The restore ends: the reader took over (the owner says so: `onEnd`),
    // the follower on this scroller follows again, or this keep gave it up
    // (standing down). The release hands it back to the owner (anchored on
    // what shows).
    const stopRestoring = () => {
      if (target === null) return;
      target = null;
      openedRef.current = { owner, key };
      releaseOwned();
    };
    // The owner holds the offset as content arrives, with the browser's
    // anchoring off, until the reader takes over (a press, their scroll, an
    // edit, a navigation) — and says so. It alone judges that moment.
    let releaseOwned = () => {};
    if (target !== null)
      releaseOwned = owner.restore(target, {
        onEnd: () => {
          releaseOwned = () => {};
          stopRestoring();
        },
      });
    let detached = false;
    const detach = () => {
      if (detached) return;
      detached = true;
      unmark();
      release();
      stopRestoring();
      el.removeEventListener("scroll", onScroll);
      window.removeEventListener("pagehide", flush);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    // What the reader sees now is this key's offset, whatever it held.
    if (rekeyed) flush();
    // A reload unmounts nothing: the page hiding is the last chance to save.
    window.addEventListener("pagehide", flush);
    // Standing down: this keep no longer owns the scroller's offset, and
    // what it kept no longer describes it. For good when a persisting
    // follower took the scroller; while another live scroller carries the
    // same shared key, until this one is alone again.
    const standDown = () => {
      if (saveTimer !== null) clearTimeout(saveTimer);
      saveTimer = null;
      stopRestoring();
      detach();
      slot.clear();
    };
    yieldKeyRef.current = standDown;
    const stopWatchingFollows = watchFollower(el, (f) => {
      if (detached) return;
      // A persisting follower took the scroller: its offset is the
      // follower's from now on.
      if (f.persists) {
        standDown();
        return;
      }
      follower = f;
      // Following again (the reader sent a turn, jumped, scrolled to the
      // end): the offset being put back is no longer theirs.
      if (f.stance() === "following") stopRestoring();
      flush();
    });
    return () => {
      stopWatchingFollows();
      if (yieldKeyRef.current === standDown) yieldKeyRef.current = null;
      // Leaving mid-restore, the place is still loading (a guard or a lazy
      // body mounting its scroller again): whoever mounts next under the key
      // carries the same restore on, so this one is no predecessor.
      const restoring = target !== null;
      if (!detached) flush();
      detach();
      if (restoring) openedRef.current = null;
      if (instances === "many" && !restoring)
        succession?.set(key, new WeakRef(el));
    };
  }, [owner, key, instances, slot, succession, turn]);
}
