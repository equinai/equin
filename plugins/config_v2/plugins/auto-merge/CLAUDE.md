# auto-merge

Config updates merged automatically, for the user. When an update moves a
config's defaults under a user override, the registry (`config_v2/server`)
merges the override onto the new defaults itself whenever the result passes
the live schema — what the merge cannot decide is a provisional pick
(`picked`) listed in the record for review — and leaves a record beside the
document (`<name>.merge.jsonc`). This plugin is everything about those
records except writing them. config_v2 never names it.

Design: [`research/2026-11-24-global-config-auto-merge.md`](../../../../research/2026-11-24-global-config-auto-merge.md)
(phases 2, 3 and 6 of 6: record, auto-apply, Undo, the notification; the
developer review; the placement job).

- **Chains**: a record covers every merge since a person last validated the
  config (config_v2's "One record per document since a person last validated
  it"): the review's left column is the config as last reviewed, the header
  says how many updates merged since and lists each (its notes, a field
  changed between), Undo puts the reviewed state back. Looks good, Undo or a
  hand-resolved conflict validates; an edit does not.
- **Live values** (`core/`): `config-v2.auto-merges` (every document with a
  record, as a summary: status, notes, removed fields) and
  `config-v2.auto-merge` (`{ path, scopeId? }`: the full record and where it
  stands — `current`, `superseded` by a later update, `edited` since, `undone`
  — and `editedFields`, the top-level fields the user changed since).
  Both read the store on load (the list memoized on each document's file
  stamps) and move with the registry's document fan-out
  (`onDocumentChange`), which every record write ends in.
- **Endpoints**: `POST /api/config-v2/auto-merge/undo` (targets → the
  registry's `undoAutoMergeByPath`, which leaves the record as an `undone`
  tombstone so the next boot does not merge the same update again; a target
  it refuses — `AutoMergeUndoRefused` only — is answered in `refused`, the
  rest undo), `/ack` (`stampAutoMergeByPath(…, "acknowledgedAt")`, only
  for the record it names — Dismiss / Looks good) and `/resolve-field`
  (`resolveAutoMergeFieldByPath`, a merge `path`: a value the merge picked
  provisionally — a `picked` decision's path — or a top-level field it
  touched. Keep records the choice; mine / new-default / both rewrite that
  value through the schema (mine re-adds a row the update removed after its
  neighbour from your list; at an `order` pick each reorders the list; both
  only where the pick has a `both` value) and
  mirror it into the record's `result`, so the merge stays current and Undo
  still restores the pre-merge state; refused — 400,
  `AutoMergeResolveRefused` — for a field edited since, a record replaced,
  undone or superseded, a deep path the merge made no choice at, a removed
  field's mine, a both where the changes clash, or a result the schema
  refuses). The review below sends mine / new-default / both from a
  conflict's picks.
- **Notification** (`server/`, the `config-auto-merge.notify` warm-up): one
  user notification per batch (category `updates`) for every record in force (current, or edited — a merge chained onto an edit)
  no notification announced yet, each record then stamped `notifiedAt`; the
  row's dedupe key is the batch's record ids. Its action `config-auto-merge`
  is Undo for every announced merge still undoable, and draws nothing once
  none is (undone, superseded, edited).
- **Banner** (`web/`, `ConfigDetailSlots.Banner`): above the merged config in
  Settings → Config, by audience (`useAudience`):
  - a user: "Updated with the new defaults; your changes kept · N notes",
    each field the update removed, Undo (off once edited since), Dismiss;
  - a developer (marked): the review (`auto-merge-review.tsx`, the approved
    proto-1797676173-tc3fpv) — where the file is, when it merged, the
    attention count, Undo merge and Looks good (the ack; "Reviewed" after),
    then a standard three-way merge: **Yours | Merged — what you use now |
    The update's**, each the value itself and each highlighted against the
    common origin (yours blue, merged green, the update's violet); "Show
    common origin" adds the origin (the old default) as a column on the
    left. The model is pure, in core (`review-diff.ts`: `prepareReviewDiff`
    → node tree, `reviewDiffRows` → rows, `reviewColumns(showOrigin)`): rows
    align by JSON node — object keys, list rows by the merge's own key
    (`pairRows`), drawn in one shared order (the result's) so they line up —
    a row moved against the origin is tinted as a change and marked ⇅, its
    tooltip saying where it really sits in that column — and a renamed field
    one row whose key changes; seeded row ids are dropped. An absent key
    reads as the field's default on the update's side only (the new default,
    the result): on the old default and yours, written against the old code,
    it is a field the update added and reads as added (labels, defaults and
    nesting from the descriptor's fields). Every object, list and multi-line
    string folds: unchanged ones start folded with a preview, changed ones
    (against the origin too: a change both sides made alike) open, and Expand
    all / Collapse all overrides both. Short strings get a word diff;
    multi-line ones a line diff (lines paired by likeness, each paired with
    the origin's line even while the origin column is hidden) with word
    marks inside. Amber only for the two attention states. **A conflict** (a
    `picked` decision, `ReviewConflict`: its cause, `pickInUse`, whether a
    review chose it, whether a `both` exists) is its value's own rows (amber
    bar) under a head — what it is ("you and the update both changed it" /
    "you changed it, the update removed it"), its state ("Using yours for
    now — pick one" / "Using the update's") — with a pick under each column:
    Use mine / Keep it, Use both (or "not both" when they clash), Use the
    update's / Remove it, the side in use reading "✓ In use (for now)" —
    itself a button confirming the merge's pick (`keep`) — or "✓ In use" once
    chosen (`/resolve-field` at its path). Never a second copy of the value: a
    removal is an empty (hatched) cell. A value of the user's the update
    dropped says why in the merged column.
- **Nav** (`ConfigNavSlots`): one split of the merges in force (current or
  edited) by review, `autoMergeReview` (core), read by everything below so
  the list and the count cannot disagree. The `autoMerged` field — configs
  with a merge in force nobody reviewed yet (any scope) — is the to-do the
  authored `auto-merged` view lists: Looks good / Dismiss takes a config off
  it. The `autoMergeReviewed` field — configs whose merges in force were all
  reviewed — is the history, listed by the `auto-merge-reviewed` view
  ("Reviewed merges"). For a developer, a notice counts the to-do's configs;
  its Review switches the nav to the `auto-merged` view.

Retired fields (phase 4): the banner names each field the update removed
(with the descriptor's reason) and each it renamed (your value moved with it);
the review shows a renamed field as one row, its old key on the left.

**Placement job** (`machine/`, `config-auto-merge.place`, phase 6). The merge
puts a row the update added after its neighbour, which matched what authors
committed in only part of the history replay. Where it placed such a row in
a list the user changed, `deepMerge` reports a `ListPlacement` (the list's
path, the merge's order as row keys, the `movable` rows — the update's
additions) and the record's `placement` is `pending`. The
`config-auto-merge.place` warm-up queues one job per pending record (keyed on
the record id); the job asks Sonnet once for every list's order — keys only,
never content (`placementPrompt` / `PLACEMENT_SYSTEM`, config_v2 core) — and
hands the answer to `settleAutoMergePlacementByPath` (config_v2/server),
which writes a list's order only when it is a permutation of the merge's
that keeps every non-new row in its relative order (`checkPlacement`) and the
override still holds, at that list, what the merge wrote; the record's
`result` moves with it, so the merge stays current and Undo still restores the
pre-merge state. Every other answer is `rejected` and the merge's order
stands. Skipped quietly (recorded on the merge, nothing asked, no retry): no
Claude account that can run (`checkLaunchReadiness`), a usage limit (not held
for the reset — the merge already stands), a failed call, or a merge undone,
superseded or edited since. The developer review's header says what the
placement did (`placementSummary`). Tested with the model stubbed (`place.test.ts`) and the
write in `registry.test.ts`. Why the model may only re-place: given the whole
document, Sonnet placed new rows better 34 times in the replay but undid
deletions, dropped additions or resurrected removed rows in 18 cases the
deterministic merge got right.

Not here yet (a later phase): merging at a config generation's derivation
instead of at boot (5).

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Config updates merged automatically, in the app: above a merged config in Settings → Config, a line for users (updated with the new defaults, your changes kept, the fields the update removed, Undo, Dismiss) and for developers the review — a JSON-aware three-way merge, Yours | Merged | The update's, each highlighted against the common origin (an optional column; rows aligned by node and list-row key, every object and list folding, word and line diffs in changed text, Expand all), a conflict as its value's own rows under a head with a pick under each column (Use mine / Use both / Use the update's), a dropped value with its reason, Undo merge and Looks good; the config nav's Auto-merged field (the merges in force nobody reviewed yet: the to-do its authored view lists) and Reviewed field (the merges in force reviewed: the history, its own view), and, for developers, a notice counting the same to-do; and the Undo of the update notification announcing them (config-auto-merge). Serves the automatic-merge records the config registry writes when an update's new defaults merge cleanly under a user override: config-v2.auto-merges (every document with one) and config-v2.auto-merge (one document's record and where it stands — current, superseded, edited since), moved with the registry's document fan-out; and POST /api/config-v2/auto-merge/undo (put the normal conflict back) /ack (dismiss the note — Mark reviewed) and /resolve-field (the developer review's Keep / Use mine / Use new default on one field); and the config-auto-merge.notify warm-up, which writes ONE user notification (category updates, action config-auto-merge — Undo) for every merge record no notification announced yet, each then stamped notified.
- Web:
  - Contributes:
    - `ConfigDetailSlots.Banner` → `AutoMergeBanner`
    - `Notifications.Action` "config-auto-merge"
    - `ConfigNavSlots.Field` → `AutoMergedNavField`
    - `ConfigNavSlots.Field` → `AutoMergeReviewedNavField`
    - `ConfigNavSlots.Notice` → `AutoMergeNavNotice`
  - Uses: 32 symbols — full list in [REFERENCE.md](./REFERENCE.md)
    - `config_v2/settings` ×4
    - `infra/endpoints` ×3
    - `network/live/live-state` ×3
    - `primitives/css/ui-kit` ×3
    - `primitives/css/fill` ×2
    - `primitives/virtual-rows/row-fold` ×2
    - `shell/notifications` ×2
    - `audience/developer-mark.DeveloperMark`
    - `audience.useAudience`
    - `config_v2.useConfigRegistrations`
    - `network/live.useLive`
    - `primitives/css/grid.Grid`
    - `primitives/css/rigid.rigidClass`
    - `primitives/css/script-var.defineScriptVar`
    - `primitives/css/scroll.Scroll`
    - `primitives/css/spacing.Stack`
    - `primitives/css/text.Text`
    - `primitives/css/yield.yieldClass`
    - `primitives/relative-time.RelativeTime`
    - `ui/icons.Icon`
- Server:
  - Contributes:
    - `resource.declare` "config-v2.auto-merge"
    - `resource.declare` "config-v2.auto-merges"
  - Uses:
    - `config_v2.AutoMergeResolveRefused`
    - `config_v2.AutoMergeState`
    - `config_v2.AutoMergeUndoRefused`
    - `config_v2.configRegistryReady`
    - `config_v2.ConfigStore`
    - `config_v2.getAllDescriptors`
    - `config_v2.onDocumentChange`
    - `config_v2.readAutoMerge`
    - `config_v2.resolveAutoMergeFieldByPath`
    - `config_v2.stampAutoMergeByPath`
    - `config_v2.undoAutoMergeByPath`
    - `infra/warmup.defineWarmup`
    - `network/live.serveValue`
    - `shell/notifications.recordNotification`
  - Exports (values): `listAutoMerges`
  - Register: `defineWarmup('config-auto-merge.notify')`
  - Resources:
    - `config-v2.auto-merge` (push, notified, whole: a subset of one config document's field keys)
    - `config-v2.auto-merges` (push, notified, whole: one per config document merged automatically — at most one per registered descriptor and scope (~250), whole: the fields one config document's merge dropped — its fields)
  - Routes:
    - `POST /api/config-v2/auto-merge/undo`
    - `POST /api/config-v2/auto-merge/ack`
    - `POST /api/config-v2/auto-merge/resolve-field`
- Core:
  - Uses:
    - `config_v2.ConfigMergeRecord`
    - `config_v2.configMergeRecordSchema`
    - `config_v2.JsonValue`
    - `config_v2.MergePath`
    - `config_v2.pairRows`
    - `config_v2.PickCause`
    - `config_v2.pickChosen`
    - `config_v2.pickInUse`
    - `config_v2.PickSide`
    - `config_v2.valueAtMergePath`
    - `config_v2.withoutSeededIds`
    - `config_v2.withValueAtMergePath`
    - `fields/list/config.isListFieldDef`
    - `fields/object/config.isObjectFieldDef`
    - `infra/endpoints.defineEndpoint`
    - `network/live.liveValue`
    - `packages/list-bound.wholeList`
  - Exports (types):
    - `AutoMergePayload`
    - `AutoMergeReview`
    - `AutoMergeStateView`
    - `AutoMergeSummary`
    - `PreparedReview`
    - `ReviewAttention`
    - `ReviewCell`
    - `ReviewColumn`
    - `ReviewConflict`
    - `ReviewNode`
    - `ReviewOpen`
    - `ReviewRole`
    - `ReviewRow`
    - `ReviewSeg`
    - `ReviewSide`
  - Exports (values):
    - `acknowledgeAutoMerge`
    - `AUTO_MERGE_ACTION_KIND`
    - `AUTO_MERGE_NOTIFICATION_TYPE`
    - `autoMergeDescription`
    - `autoMergePayloadSchema`
    - `autoMergeReview`
    - `autoMergeStateSchema`
    - `autoMergeSummarySchema`
    - `configAutoMerge`
    - `configAutoMerges`
    - `configDisplayName`
    - `MERGE_COLUMNS`
    - `ORIGIN_COLUMN`
    - `placementNotes`
    - `placementSummary`
    - `prepareReviewDiff`
    - `resolveAutoMergeField`
    - `reviewColumns`
    - `reviewDiffRows`
    - `startsOpen`
    - `undoAutoMerge`
- Cross-plugin:
  - Uses tokens: 21 vars — full list in [REFERENCE.md](./REFERENCE.md)
    - `ui/tokens/color-palette` ×8
    - `ui/tokens/diff-palette` ×6
    - `ui/tokens/density` ×2
    - `ui/tokens/font-family` ×2
    - `ui/tokens/shape` ×2
    - `ui/tokens/type-scale --font-scale`
- Machine:
  - Register:
    - `defineJob('config-auto-merge.place')`
    - `defineWarmup('config-auto-merge.place')`

<!-- AUTOGENERATED:END -->
