# Scroll offsets in kept-state's view tier

Task: task-1797762659-lvh9bw. Follows task-1797762647-tjtisw (a kept scroller
restores whenever its key has an entry).

## Context

A scroller's kept offset is view state, but auto-scroll kept it in a system of
its own: a scope (`KeepScrollScope`, keyed by `usePaneInstanceKey`: surface,
pane uuid, pane id, address, views), a store (`auto-scroll.reload-offsets`,
64 KB) and a lifetime (TTL only: `forgetKeepScope` never reached it). Two
definitions of "the place view state belongs to", two budgets, two lifetimes.

## Decision: merge

The place, the store and the cleanup become kept-state's. What stays in
auto-scroll is only what the `KeepScope` path cannot say: which **content** of
the place a scroller shows.

- **Entry**: `kept/<KeepScope path>|auto-scroll.offset#<hash53(content)>.<name>`
  in the pooled `kept.view`. `forgetKeepScope` drops it with the place.
- **kept-state** gains the render-free twin of `useKept` for view state:
  `useKeptSlot(kept, key)` → `{ read, write, clear } | null` (null outside
  every `KeepScope` or with a `null` key). `readDraft` / `writeDraft` under the
  pooled id; no React state, no render per write.
- **auto-scroll**: `KeepScrollScope` → `KeptScrollContent content="…"`. It
  names the content (not a place) and still holds the succession record. The
  offset store is deleted. `useScrollAcrossReload` is no longer exported in
  spirit: `useKeptScroll(name)` is the one entry (place from `useKeepScope`,
  content from `KeptScrollContent`).
- **pane**: `usePaneInstanceKey` → `usePaneContentKey` (pane id, address,
  views). Surface and uuid leave the key: they are the `KeepScope` path
  (`t:<tab>/p:<uuid>`).
- **app-shell** sidebar: content `sidebar:<slot id>` under the tab's scope.
- **Budget**: `kept.view` 256 KB → 320 KB (the two budgets added; the session
  total is unchanged).

## The points weighed

| Point | Answer |
|---|---|
| Address and views are in today's key | Kept, as the content qualifier inside the entry's key. Putting them in the `KeepScope` path would re-key every other view state of the pane (a search query would be lost on a view switch). |
| Close, then browser Back to the closed pane | The offset is gone with the rest of the pane's view state: the pane opens at its top, as its folds and selection reset. Accepted: one rule for all view state. Only an explicit close forgets; a Back/Forward that pops history forgets nothing. |
| Scrollers outside a pane | The sidebar names its content under the tab's scope. A scroller with no `KeptScrollContent` above it keeps nothing, as before (a call site shared by two apps in one tab would otherwise restore one's offset in the other). |
| Popups, shared call-site keys | Unchanged: the claims are keyed by place + content + name. |
| Write frequency, the pool's budget | Same writes as before (150 ms trailing debounce, unmount, `pagehide`), immediate, no render. Content is hashed so an entry is ~150 B whatever the address; the pool grows by the old store's cap. |
| Layering | kept-state imports web-storage, latest-ref and web-sdk only; ui-kit already imports both kept-state and auto-scroll. auto-scroll → kept-state adds no cycle and no ui-kit edge. |

Upgrade: entries of the old store are not carried over (view state, best
effort); they stay in session storage until the tab closes.

## Files

- `plugins/primitives/plugins/kept-state/web/{use-kept-slot.ts,index.ts,define-kept.ts}`
- `plugins/primitives/plugins/dom/plugins/auto-scroll/web/{keep-scroll-scope.tsx → kept-scroll-content.tsx, use-scroll-across-reload.ts, index.ts}`
- `plugins/primitives/plugins/pane/web/{pane.ts, components/pane-box.tsx, pane-chrome.tsx, pane-scroll.tsx}`
- `plugins/primitives/plugins/app-shell/web/components/app-shell-layout.tsx`
- tests: css/scroll `default-keep`, loss-detector `scroll-loss`, pane `kept-scroll-key`, kept-state (slot + forget)
- docs: kept-state, auto-scroll, css/scroll, pane

## Verification

- `./equin test` on the four test files, plus a new case: `forgetKeepScope`
  drops a scroller's entry.
- `./equin build`; e2e `apps/sonata/library/e2e/library-scroll-return.ts`,
  auto-scroll's `anchor-invariant.ts` (`mail-reload`) and `follower.ts`.
- By hand on the build: reload restores, a tab switch restores, a closed pane
  leaves no `auto-scroll.offset` entry in session storage.
- Independent review of the diff against the merge-base, then push.
