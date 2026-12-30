# threads

Mail's index pane (`/mail`): one DataView over the live `mail.threads`
window (`cache/core`), its views listed by the mail sidebar — the app
shell's sidebar beside the columns (`MailShell.Sidebar`, drawn by
`MailLayout`). Both read ONE model of the views, held above the app by
`MailViewsScope` (a `MailShell.Provider`, data-view's `DataViewViews`): the locked views (built-ins,
the sorting set, one per label) are built there, and a view the URL names
that waits on a read (a label, Upcoming / Pending) holds the views not ready
rather than rewrite the address. Matches
prototype `proto-1795656296-rtsmk5`. Triage (step 6) is here; the sidebar's
Compose and account foot and the reader's reply box come from `mail/compose`.

The open thread (`mailThreadPane`) is a column beside the list, under
Miller's rules like every app's: a pair down to a 600px row, one column
below (the reader alone, ← back to the list), the stack on a phone.

## Views

- **Built-ins** (`core/internal/views.ts`, `MAIL_BUILT_IN_VIEWS`): Inbox,
  Sent, Drafts, Done, Spam, Trash — DataView **locked** views
  (`viewEdits.locked`): copy-only, an edit is a working copy saved as a NEW
  view. Their place is the config's: `config/apps/mail/threads/mail.threads.jsonc`
  holds a placeholder row per built-in, so they drag among the user's views.
- **The Inbox's filter is the cache's `mailInboxView`** (one rule, nothing
  ANDed in, default order and limit, no search): its first page is the tuple
  the boot preload answers. Keep it so.
- Every view but Spam and Trash leaves spam and trash out (`lacks-nested`):
  the provider's query is over every message. That rule is **locked**
  (`FilterRule.locked`): a base rule of the view, carried into every view
  saved from it, shown dimmed in the Filter panel, never a chip, never
  removable.
- The Filter offers only what the provider runs: `mail.threads` declares
  `filterOps: MAIL_QUERY_OPS` plus the derived columns' (`MAIL_DERIVED_OPS`).
- **The sort's fields** (Bundle, Needs you, Sorting; `web/internal/sort-fields.tsx`)
  are hidden by default, and neither filterable nor groupable while
  `mail-sorting` is off.
- **The Inbox's bundles** (Mail v2 design step 6, while `mail-sorting` is
  on: `MAIL_INBOX_VIEW_SORTED`): the same window, folded BY THE CACHE
  (`MAIL_INBOX_FOLD = { by: "fold", head: "foldHead" }`, DataView's headed
  fold, `FoldByHeadRule`) — needs you, sorting / could not sort, Direct
  mail and pinned mail keep their own rows (a locked one stays in its
  bundle; Done all leaves it there) (their `fold` is null:
  sorting's `mailInboxFoldOf`); everything else is ONE row per bundle at its
  newest mail's place inside the date sections, opening in place. **A bundle
  row stands for the whole bundle**: the Inbox read answers the loose
  threads plus each bundle's head (its newest processed thread), whose
  `foldSummary` holds the bundle's count, unread count and senders over
  every thread Mail has processed of the Inbox — "+" while the Inbox query's
  coverage does not reach the provider's end. Scrolling processes older mail
  and the counts grow; a refill never trickles mail into a bundle row's count
  (the 2026-12-03 report: Going out "2+", ~300 behind it). Opened, the bundle reads its own threads (`fold = <bundle>`,
  paged in the group, "Show more"). A mail is in the Inbox OR its bundle
  (one row set).
  A bundled label is a bundle value (`l:<id>`, the thread's `bundle`), and
  wins over a built-in one; mail needing you keeps its own row under it.
  **A delivery parcel is a bundle of its own** (`p:<id>`, the thread's
  derived `parcel`, from sorting's thread → parcel index): its mail folds
  under it instead of its built-in bundle (Purchases, mostly) — a bundled
  label still wins — for as long as that mail is in the Inbox, whatever
  Deliveries keeps (a Clear or the parcel's age there changes nothing: the
  user's call, 2026-12-10). Named by its item (`mail.parcel-names`, the
  fold field's options), a delivery glyph, shop · carrier as its hint; its
  ⋯ menu's Open in Deliveries opens that view.
  **A trip is a bundle of its own too** (`t:<id>`, the derived `trip`):
  a trip's bookings and the mail about it fold under one row, before a
  parcel — but Direct mail keeps its own row (it shows inside the trip),
  and a bundled label still wins. Two slots let another plugin draw it:
  `MailBundle` (a dispatch slot keyed by `mailFoldKind(value)` — trip,
  parcel, label, bundle; props `{ group, open, host }`) draws a bundle of a
  kind — its row (`component`: `mail/deliveries`' ParcelRow, `mail/trips`'
  TripRow), `Leading` (its tile), `Body?` (drawn open, ABOVE its threads:
  a trip's itinerary, a parcel's pickup and to-do — `foldBy.renderOpen`'s
  `{ body, members: true }`) and `Actions?` (before the bundle's own ⋯ and
  Done all: a parcel's Done / Not done); no contribution (a label, a
  built-in bundle): the bundle row below. An open bundle's threads are
  always real rows of the list (selectable, j / k). `MailReaderNotes` (a
  render slot: `{ threadId, threadLink, openView }`) draws notes under the
  reader's fact card.
  `openView(viewId, rowId?)` opens a view on one of its rows (`openRowId`,
  carried in the address). The
  Bundle field's options (`sort-fields.tsx`) name each value (a built-in's
  name and glyph, a label's name and colour). The bundle row
  (`components/bundle-row.tsx`, `foldBy.renderRow` / `renderLeading`) is
  drawn on the thread row's own grid (`MailRowGrid`, `thread-row.tsx`), so
  it lines up with the mail around it: its icon in the avatar's box, its
  name and count where a sender is, "N new" and who wrote where a subject
  is, a faint chevron among the marks, its newest mail's time where a time
  is; open, it lifts out of its day's card (DataView's fold lift); hover — ⋯ (Show as a bundle for a label, Mark all
  as read, Open as a view / Open label) and **Done all** (✓✓). Done all and
  Mark all as read act on the conversations the OPEN bundle draws, and are
  offered only while it is open ("A bundle's Done all" below).
- **Bundle views** (`MAIL_BUNDLE_VIEWS`, `bundle-<id>`): one locked view per
  built-in bundle but Direct — every thread of the bundle, Done included,
  never spam or trash (the bin rule and the bundle, locked; the user's call,
  2026-12-09), answered by the cache from sorting's candidates — listed in the
  sidebar's **Bundles** section (Other included, to review what fits none).
  A label's "Show as a bundle" is in its ⋯ menu (sidebar, bundle row);
  Settings → Config → mail-bundles holds them all.
- **Pending** (`MAIL_PENDING_VIEW`, `pending`, while `mail-sorting` is on,
  its placeholder under Upcoming; hidden by default — folded under More with
  Spam and Trash, the user's call: Inbox mail in it keeps its own
  "sorting…" row in the Inbox anyway): every thread still in the sort
  queue — `sortState` sorting or failed (a locked `or` of two "is" rules) —
  wherever it is (Inbox, Done, a label), never Spam or Trash (the user's
  call, 2026-12-03). Its filter is sorting's `MAIL_PENDING_WHERE`; the cache
  answers it from sorting's candidates (cache CLAUDE.md, "A residual over
  local columns is answered from its candidates"), the same read as its
  count `usePendingCount` (`mail-sorting.pending-count`, `mailCache.count`),
  so the two never disagree. Empty: "All sorted".
- **Labels**: one locked view per user label (`labelView`), a parent's
  including its sub-labels (`mailboxViewIds`), coloured by its nearest
  coloured ancestor; drawn as the sidebar's tree, not in the views list.
- **The user's own views** are config rows; "With attachments" ships premade.
- **Sources** (`MailSources`, `web/slots.ts`): the surface is a
  `DataViewSwitcher` — one view list over every list of the same mail. The
  threads (`threads`, `ThreadsSource`) are its `defaultSource`: every config
  row and locked view naming no source is theirs, so the views saved before
  the switcher kept working. Another plugin contributes a source
  (`mail/upcoming`: `upcoming`); its locked view is data here
  (`MAIL_UPCOMING_VIEW`, `source: "upcoming"`), listed after the Inbox only
  while `mail-sorting` is on (its placeholder is dropped while off).
  `MailHostProps` hands every source the mailboxes, the active view, the
  open thread and the link that opens one.
- The action name "Done" is `DONE_LABEL`, spelled once.
- **A thread's primary action** is `primaryMailAction` (cache/core) over its
  messages' mailbox union: the Inbox wins, so a thread with one message in
  the Inbox and a reply in spam (or the trash) is Done, pinnable and in Done
  all like any Inbox thread.

## The surface (`web/components`)

- `thread-members.tsx` — **one thread row everywhere**: `threadRowParts`
  (the row — `ThreadRow` with its Files cell, `MAIL_FILES_FIELD`, a
  `rowRead` —, the avatar, `ThreadItemActions`, the reader link, the
  fields) is what `ThreadsSource` draws its rows with, and
  `useThreadMembers(host, column?)` the same parts for threads under
  another list's row (data-view list `members`: Deliveries' parcels,
  Trips' trips; `column` — a parcel's step after the sender).
  `bundleThreadsRead("parcel" | "trip", id)` is a bundle's threads
  (`mail.threads` where `parcel` / `trip` = id, never spam or trash, newest
  first, answered from the cache), `threadSelection(inTrash)` the bottom
  selection bar, `mailThreadsStepper` j / k — all exported by the web
  barrel.
- `mail-screen.tsx` — the switcher (`MailScreen`) and the threads source
  (`ThreadsSource`): `fixedOrder` live source (date desc only, no
  Sort), list rows by `renderRow` (`thread-row.tsx`), `errorState` renders a
  `not-connected` refusal through the provider's connect surface
  (`MailProviderUi.Connect`), the empty Inbox is "All done".
- `mail-views-scope.tsx` — `MailViewsScope`: the views' one model, above
  the app (`DataViewViews`, its active view the index pane's address).
- `mail-sidebar.tsx` — the app sidebar's section (`MailShell.Sidebar`),
  under the shell's brand row (its only header — the active view is the
  highlighted row, so no name line repeats it): Compose, the views list (`DataViewViewList
  surface={THREADS_VIEW}`, counts from the mailbox counts, Spam / Trash
  `tucked`: listed after every other view — the user's own included —
  folded under More until asked for; More is one `useCollapsible({ parts })`
  keyed by view id — its trigger bag on the More row, each tucked row a part
  folding with motion — the active view never folded), "+ New view" (the active view's filter as a view of one's own), the
  label tree — the shared tag picker's tree (`TagPickerPanel`, see Labels).
- `mail-toolbar.tsx` — the toolbar arrangement: the search box ("Search
  mail": the provider's own search, the `query` column) with Filter and
  Display inside, and `DataViewFilterChips` while the view is one's own or
  edited.
- **Search runs over all mail by default** (the user's call, 2026-12-09):
  the threads source declares `searchEverywhere` — `mailboxes hasNone
  [role:spam, role:trash]`, "All mail" — so a query drops the active view's
  filter and its bundles (data-view, "Search everywhere"). While a query is
  typed the rules row leads with the scope control ("All mail" / "In:
  <view>", `ToolbarParts.searchScope`); searching all mail it shows only
  that (the view's rule chips and Save / Discard do not apply), "In:
  <view>" brings them back. Clearing the query returns to All mail.
- The day groups hide their counts through the Mail theme (`groupCount`).
- `threads-tail.tsx` — the list's end line (`footnote` as a function,
  `DataViewTailLine`), shown only while the user waits or must act (the
  user's call, 2026-12-05, superseding dec-1796231539-6yh20q's always-on
  line): "Checking older mail… back to 12 Nov · 140+ in bundles" once a
  page has taken over a second, "Paused while Gmail is busy · resumes in
  18 s", "Couldn't load older mail · Retry" — how far back from the cache's
  `mail.coverage`. Nothing at the end or with more to scroll to.

## Triage (`web/internal/actions.tsx`)

- **`useMailActions().run(rows, op)`**: `writeRows(mailThreads, …)` — the op
  drawn at once on every read of `mail.threads` (the row leaves each view it
  no longer matches, changes in the others; `network/live`'s row overlay,
  with the cache's own `applyMailOp`) — the send to
  `POST /api/mail/threads/apply`, and a toast with Undo (the inverse ops the
  server answers, each thread as the cache held it). A failed send raises an
  error toast; nothing reverts silently. Actions take thread ids — the
  selection bar never reads the selected threads' rows.
- **Done all acts on the conversations shown, never on hidden ones** (the
  user's rule, 2026-12-30, replacing the whole-bundle Done all of 12-04). It
  is the API's shape: `run(target, op)` takes one thread, the ticked ones, or
  `DrawnRows` (data-view), the rows a day or a bundle draws, which only
  DataView makes; no endpoint takes a bundle or a view.
  `doneAllTarget(drawn)` keeps those whose action is Done, locked ones left
  out (counted in the toast); `null`: not offered. Sent as ids (`POST
  /api/mail/threads/apply`, 1,000 per call), drawn at once, toast with Undo.
  - **A day's** (each day section's header): the rows drawn on their own in
    it, never a bundle row nor anything inside it; none while the day is
    collapsed.
  - **A bundle's** (its row's ✓✓): the threads the open bundle lists, those
    scrolled off screen included, those behind "Show more" not. Closed, it
    lists none: no Done all. With more behind them, the next page moves in
    and the bundle stays open.
- **Lock** (`mail/pins`, the `locked` column): the hover Lock / Unlock, only
  where the thread's action is Done (the Inbox). A locked thread's Done is
  off — its row's and the reader's Done disabled, `e` and the fact card's
  Done not offered, every Done all leaving it — so it cannot be dropped by
  accident; Delete still works. Locked, a quiet filled lock by the row's time.
  **The server refuses it too** (cache `mailOpLocked`): `POST
  /api/mail/threads/apply` leaves a locked thread out of a Done and answers
  it in `locked`, so the selection bar's Done (ids only) and any other path
  cannot drop it. The prediction agrees (`applyMailOp` leaves a row holding
  its lock as it was), and `run` re-raises its toast once the server names
  locked threads ("3 marked done · 1 locked kept", Undo only for the 3).
- **Pin** (`mail/pins`, the `pinned` column): the ⋯ menu's Pin / Unpin
  (the Inbox only): the thread keeps its own row in the Inbox, out of its
  bundle (`MAIL_INBOX_FOLD`'s `keep-pinned`); a quiet filled pin by the
  row's time. Both marks end when the thread leaves the Inbox.
- **Where**: each row's hover cluster (`ThreadItemActions` "triage": Lock, Label
  (the label picker), ⋯ — Pin, Delete (not in the trash) — and the primary
  action), the reader's bar
  (`panes.tsx`: the same, its ⋯ menu also holding Mark as read / unread —
  off the bar, as it is rarely used; Done, Delete and the
  rest open the next thread of the list — the one below, else above, through
  the list's stepper (`mailThreadsStepper`, the same step as j / k) — and
  close the reader only when there is none, or the thread is not in the list;
  inside an open bundle, the bundle's next thread — `stepOffOpenThread`,
  `web/internal/stepper.ts`). The row's own Done / Delete on the OPEN
  thread's row steps the reader the same way (`RowTriage`), and the selection bar (DataView checkbox selection
  in the list view, `bar: "bottom"`: Done, Label, Mark as read, Delete or
  Restore).
- **Opening marks read**: the thread pane marks its thread read once per
  open (no toast).
- **Keys**: j / k (the list's `stepKeys`: next / previous thread, opened and
  so marked read), e (the open thread's primary action), # (delete it; with
  or without Shift, for layouts where it is unshifted), / (focus the search
  box; Shift+/ too). In the Unread view an opened thread leaves the view as
  it is marked read, so j then starts from the top. No s: Starred is out of Mail. c (compose), r / a / f (reply, reply all,
  forward) are compose's (`mail/compose`).
- **Labels** are edited with the shared tag picker (`tag-tree/picker`), fed by
  `useMailLabelSource` (`web/internal/label-source.ts`): the user labels as
  `TagPickerRow`s (ranked by name — Gmail keeps no label order), the writes
  the label endpoints (create a `/` path, `PATCH /api/mail/labels/:id`
  rename / move / colour, delete — its sub-labels move up), and the
  provider's abilities: no manual order (a drag only nests), no icons, no
  shading, the provider's palette (`mail.account-status`'s `mailboxColors`).
  - The row, reader and selection bar's Label is `LabelPicker`: a
    `TagPickerPopover` over that source, `closeOnPick={false}`, each pick
    toggling one label on the threads (a selection tracks what it added, so
    a second pick takes it off again).
  - The sidebar's label tree is `TagPickerPanel` over it: no search, the open
    label view highlighted, own unread counts, ＋ / ⋯ / double-click rename /
    drag-to-nest, "New label" at the foot, Duplicate view in the ⋯ menu.
  - The `mailboxes` field's options are the labels as a tag forest
    (`tagFieldOptions`), the roles and categories `fixed` and `quiet`; its
    `onEditValues` makes the standard tags editor (the tag picker) a labels
    op. No grouping by labels: a multi-value grouping does not exist in
    data-view, and the provider's fixed order allows only the date grouping.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Mail's index pane (/mail): one DataView over the live mail.threads window — rows are threads, newest first, grouped by received day, searched by the provider's own search (the query column) — whose views (one view list over the Mail surface's sources, MailSources: the threads, the default for every view naming none, and any other list of the same mail a plugin contributes — Upcoming, shown under the Inbox while Mail sorting is on) are the built-ins (Inbox, Sent, Drafts, Done, Spam, Trash: locked, copy-only, code-defined, the Inbox filter in one place for the boot preload), one per user label (a parent's includes its sub-labels) and the user's own saved views. The mail sidebar is the app shell's sidebar beside the columns (MailShell.Sidebar), reading the views MailViewsScope (a MailShell.Provider) holds above the app (DataViewViews): Compose, one drag-reorderable list of views (Spam and Trash folded under More), + New view, and the label tree. The toolbar is the search box with Filter and Display inside it, and the view's rules as chips while it is the user's own or edited. A refused window renders by its code: not connected draws the provider's connect surface. Triage: each row's hover actions (Lock, Label, ⋯ — Pin, Delete —, and Done — Restore in the trash, Not spam in spam, Move to Inbox elsewhere), checkbox selection with a bottom selection bar (Done, Label, Mark as read, Delete / Restore), the reader's bar (the same, its ⋯ menu also holding Mark as unread), a thread marked read when opened, undo toasts, and the keys j / k (next / previous thread), e (the primary action), # (delete) and / (search) — every op drawn at once on every view through the live row overlay and written through the cache. Labels: the shared tag picker over the account's labels (useMailLabelSource — create, nest, rename, recolour in the provider's palette, delete; no manual order or icons, which the provider has not) as the row, reader and selection bar's Label popover and as the sidebar's label tree, and the mailboxes field's options a tag forest (roles fixed) so the standard tags editor edits a thread's labels. One thread row everywhere: useThreadMembers (the row, avatar, Files cell, hover triage and reader link the thread list draws its own rows with), threadSelection (the bottom selection bar) and mailThreadsStepper (j / k) are what another list spreads into data-view list's members to draw the threads under its own rows (a parcel's, a trip's: bundleThreadsRead — a bundle's threads by parcel / trip, never spam or trash). The Inbox's bundles draw by kind through MailBundle (a dispatch slot keyed by mailFoldKind: Row, Leading, Body above the threads, Actions before the bundle's own), the bundle row when no kind contributes (a label, a built-in bundle); an open bundle's threads are always real rows of the list.
- Web:
  - Slots:
    - `mail.actions`
    - `mailThreadPane.Actions`
    - `ThreadItemActions`
    - `MailSources`
    - `MailBundle`
    - `MailReaderNotes`
  - Slot contributors:
    - `mail.actions` ← `primitives.pane`
    - `mailThreadPane.Actions` ← `primitives.pane`
    - `ThreadItemActions` ← `apps.mail.threads`
    - `ThreadItemActions` ← `apps.mail.unsubscribe`
    - `MailSources` ← `apps.mail.deliveries`
    - `MailSources` ← `apps.mail.threads`
    - `MailSources` ← `apps.mail.trips`
    - `MailSources` ← `apps.mail.upcoming`
    - `MailBundle` ← `apps.mail.deliveries`
    - `MailBundle` ← `apps.mail.trips`
    - `MailReaderNotes` ← `apps.mail.trips`
  - Contributes:
    - `Pane.Register` "mail-thread"
    - `Pane.Register` "mail-threads"
    - `ThreadItemActions` "triage" → `RowTriage`
    - `MailShell.Provider` → `MailViewsScope`
    - `MailShell.Sidebar` "Mailboxes" → `MailSidebar`
    - `MailSources` "Mail" → `ThreadsSource`
  - Uses: 94 symbols — full list in [REFERENCE.md](./REFERENCE.md)
    - `primitives/data-view` ×19
    - `primitives/css/ui-kit` ×11
    - `primitives/pane` ×6
    - `network/live/live-state` ×5
    - `apps/mail/compose` ×4
    - `apps/mail/facts` ×3
    - `config_v2` ×3
    - `primitives/data-view/list` ×3
    - `apps/mail/provider` ×2
    - `apps/mail/reader` ×2
    - `infra/endpoints` ×2
    - `network/live` ×2
    - `primitives/css/fill` ×2
    - `primitives/css/row` ×2
    - `primitives/css/spacing` ×2
    - `primitives/slot-render` ×2
    - `tag-tree/picker` ×2
    - `apps/mail/avatars.SenderAvatar`
    - `apps/mail/cache.MailProviderChoice`
    - `apps/mail/shell.MailShell`
    - `fields/date/format.useDateFormatter`
    - `network/live/optimistic-mutation.writeRows`
    - `primitives/collapsible.useCollapsible`
    - `primitives/css/center.Center`
    - `primitives/css/cluster.Cluster`
    - `primitives/css/fit-row.FitRow`
    - `primitives/css/line.Line`
    - `primitives/css/rigid.rigidClass`
    - `primitives/css/scroll.Scroll`
    - `primitives/css/text.Text`
    - `primitives/dom/scroll-reveal.focusElement`
    - `primitives/icon-button.IconButton`
    - `primitives/link-gesture/new-tab.NewTabMenuItem`
    - `primitives/loading.Loading`
    - `primitives/multi-select.useMultiSelect`
    - `primitives/overlay/imperative-dialog/confirm.useConfirmDialog`
    - `primitives/shortcuts.useSurfaceShortcuts`
    - `shell/notifications.useToast`
    - `ui/icons.Icon`
  - Exports (types):
    - `MailBundleParts`
    - `MailBundleProps`
    - `MailFoldKind`
    - `MailHostProps`
    - `MailReaderNoteContribution`
    - `MailReaderNoteProps`
    - `ThreadRowParts`
  - Exports (values):
    - `bundleThreadsRead`
    - `MailBundle`
    - `mailFoldKind`
    - `MailReaderNotes`
    - `MailSources`
    - `mailThreadPane`
    - `mailThreadsStepper`
    - `ThreadItemActions`
    - `threadSelection`
    - `useThreadMembers`
- Core:
  - Uses:
    - `apps/mail/cache.mailboxViewIds`
    - `apps/mail/cache.mailInboxView`
    - `apps/mail/cache.mailThreads`
    - `apps/mail/provider.Mailbox`
    - `apps/mail/provider.MailboxId`
    - `apps/mail/provider.MailboxRole`
    - `apps/mail/provider.roleMailboxId`
    - `apps/mail/sorting.MAIL_BUNDLES`
    - `apps/mail/sorting.MailBundleId`
    - `ui/icons.IconRef`
    - `ui/icons.symbol`
  - Exports (types):
    - `MailBuiltInView`
    - `MailViewCount`
  - Exports (values):
    - `bundleOfView`
    - `bundleViewId`
    - `DONE_LABEL`
    - `labelColor`
    - `labelOfView`
    - `labelView`
    - `labelViewId`
    - `MAIL_BUILT_IN_VIEWS`
    - `MAIL_BUNDLE_VIEWS`
    - `MAIL_DELIVERIES_SOURCE`
    - `MAIL_DELIVERIES_VIEW`
    - `MAIL_INBOX_FOLD`
    - `MAIL_INBOX_MAILBOXES`
    - `MAIL_INBOX_VIEW`
    - `MAIL_INBOX_VIEW_SORTED`
    - `MAIL_PENDING_VIEW`
    - `MAIL_THREADS_SOURCE`
    - `MAIL_TRIPS_SOURCE`
    - `MAIL_TRIPS_VIEW`
    - `MAIL_TUCKED_VIEWS`
    - `MAIL_UPCOMING_SOURCE`
    - `MAIL_UPCOMING_VIEW`
- Cross-plugin:
  - Uses tokens: 26 vars — full list in [REFERENCE.md](./REFERENCE.md)
    - `ui/tokens/density` ×9
    - `ui/tokens/color-palette` ×6
    - `ui/tokens/type-scale` ×6
    - `ui/tokens/shape` ×3
    - `ui/tokens/sidebar-metrics --sidebar-row-pad-x`
    - `ui/tokens/sidebar-palette --sidebar-foreground`
  - Imported by:
    - `apps/mail/deliveries`
    - `apps/mail/thread-chip`
    - `apps/mail/trips`
    - `apps/mail/unsubscribe`
    - `apps/mail/upcoming`

<!-- AUTOGENERATED:END -->
