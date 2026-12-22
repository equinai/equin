# parcel-addon

`@parcel/watcher` 2.6.0's kqueue backend (macOS — what the file-watcher engine
runs a `writesWhileOpen` follow on) never closes a descriptor it stops
tracking: a watched file deleted or renamed, the entries of a watched directory
that goes, or a path two nested watches both hold (`unsubscribe` closes per
path, not per descriptor) — each leaks one for the life of the process. This
plugin ships the fixed build.

- **The fix** is `patches/@parcel%2Fwatcher@2.6.0.patch` (bun
  `patchedDependencies`), mostly in `src/kqueue/KqueueBackend.cc`:
  - every removal path queues the descriptor — each tree's own (nested watches
    hold separate trees), and those of a removed directory's entries — and
    closes them **after** the batch is handled. Closing mid-batch would let a
    `watchDir` of a file created in the same batch get the number back while a
    later event still names the old file.
  - a removed directory's entries go with it (`forgetDescendants`): reported
    removed to each watcher that did not ignore them, closed, and erased from
    the tree, so a directory recreated under the same name is watched afresh;
  - a removal drops only its own tree's subscriptions of a path
    (`forgetSubscriptions(path, tree)`, the one way a removal leaves the
    table). Subscriptions are keyed by path and a path is held by every tree
    that watches it; upstream erased the key, so a folder an outer watch saw
    go (renamed away, or diffed out) took the subscriptions of a watch rooted
    at or below it too: that watch's descriptors were left with nothing
    pointing at them — never closed by its `unsubscribe` — and its own
    delete, when it came, found no subscription to report to;
  - an event speaks for the subscriptions of the descriptor it fired on
    (`findSubscriptions(path, fd)`), never every subscription of the path:
    each tree opens its own descriptor of an entry and hears the change on
    it. Upstream took the whole path — after a folder was renamed away and
    the path re-created, the inner watch's stale descriptor going removed
    the outer watch's live folder (and a write to one folder diffed its
    listing into the tree watching the other); the delete branch also
    applied the firing entry's kind to every tree, so a tree holding the
    path as a folder had its entries freed with no descriptor closed;
  - a delete or rename is handled before a directory diff (a directory whose
    last entry went and which was removed reports both in one event);
  - the delete branch stops reading the `DirEntry` it just freed;
  - `unsubscribe` closes a descriptor unless another subscription holds that
    same one (upstream counted the path's subscriptions) and clears it off the
    cached tree's entry;
  - `compareDir` closes its `dup` on both early returns.

  - `start()` handles each batch's bookkeeping under the backend's mutex,
    which `watch` / `unwatch` take to change the tables: upstream read
    subscriptions an `unsubscribe` was erasing (a use-after-free — main's
    three Bun segfaults of 2026-11-06..08, in `compareDir` →
    `Watcher::isIgnored`) and grew a tree a `subscribe` was iterating;
    watchers are notified after it is released;
  - **no file-system call is made under that mutex** (only `dup` and the
    kqueue registration). Every kqueue watcher of the process waits on it,
    and while the host's metadata was cold (vnode cache recycling thousands a
    second, disk reads queueing) one slow stat there deafened all of them for
    2–6 s (report-1795610730-j1bceo). So:
    - `watch` (it overrides `Backend::watch`) reads the subscription's tree
      and opens its entries off the lock (`prepareTree`: the tree is the
      subscription's own until entered), then registers the descriptors and
      enters them in the tables under it (`commitTree`), so an event on one
      always finds its subscription. A second `watch` or an `unwatch` of the
      same watcher waits for it (`mPreparing`), and the backend is not
      dropped while one is in flight (`unref`);
    - a folder diff is planned under the lock (the subscriptions it speaks
      for, their trees held, what each tree holds of the folder; a `dup` of
      the folder's descriptor), listed — its new wanted entries stat'ed and
      opened — off it (`listFolder`), and applied under it to the trees
      still holding the folder's registration by then (`applyDiff`); a
      written file's mtime is read off it too, with `fstat` on its own
      descriptor (no path lookup, `applyLook`);
    - every descriptor is closed after the lock is released: each has left
      every table, so its number cannot be handed out before it is closed;
    - measured (a child whose libc stat/open of one path sleeps 2 s, a
      watcher of another folder written every 10 ms): a subscribe meeting
      the slow entry held that watcher 6.1–6.2 s, now 3–53 ms (the test
      below, 1 s per call);
  - **a folder is listed on a diff worker, never on the backend thread**,
    which delivers every kqueue watcher's batches: a listing there, off the
    lock but on that thread, still deafened them all while it met cold
    metadata (report-1795610730-j1bceo again on 2026-11-30 00:46–00:49, 2.2–2.5 s,
    during a database fork's I/O; main's event loop was free — max 344 ms /
    1.9 ms — and two watchers' batches were released in the same
    millisecond, as the 1,830-entry supervised runs dir took new entries).
    So:
    - the backend thread plans each diff (`planDiff`, under the lock), hands
      it to a pool of diff workers started as needed (at most
      `MAX_DIFF_WORKERS`, 8), and applies what a worker listed when it
      wakes the thread (the `mWake` pipe, registered in the kqueue). The
      worker reads what the trees held when the diff was planned (`known`),
      never a live tree: the backend thread changes them meanwhile. The
      apply re-checks the live tree; a removal meanwhile re-diffs its folder;
    - **one diff in flight per folder registration** (`mFlights`): a folder
      written while its diff is listed is diffed once more after it
      (`again`), never twice at once — two applies of one folder would race,
      and a slow folder written often would take every worker;
    - a registration has a **serial** (`KqueueSubscription::serial`, one per
      descriptor opened): a diff names its folder by it, so a folder removed
      while its diff is listed — its number closed, reopened for another
      entry — is never handed the old folder's listing;
    - the backend thread's ending is one guard (`Ending`), however it ends —
      the stop pipe or a throw: workers joined (a listing stops before its
      next stat or open once it sees `mWorkStop`; a joinable `std::thread`
      destroyed aborts), the descriptors of every diff not applied closed,
      the pipes closed, and only then `mEndedSignal`, which lets
      `~KqueueBackend` destroy the members all of that touches. Upstream
      never signalled on a throw (the destructor then waited forever);
    - an entry is opened `O_NONBLOCK`: one replaced by a FIFO between its
      kind's check and the open would wait for a writer, holding a worker
      and the ending;
    - a worker that cannot be started, or whose listing throws (out of
      memory), fails its diff loudly (the loss, to the folder's watchers),
      never the process;
    - **not covered:** a listing stuck in the kernel (a hung volume) holds
      its folder's flight, and with 8 such folders every diff queues; the
      backend thread did all of them before;
    - measured (the slowed-libc child, ~3.2 s of stat and open in one
      diff): the watcher of another folder went 3,213 ms without hearing
      its writes, now 0.4–0.9 ms; a file created in the slowed folder
      mid-diff is heard by the diff after it. The backend thread still makes
      one `fstat` per written file and the `close` of each descriptor a
      batch drops (the last close of a deleted file frees its storage);
  - `subscribe` reads a tree of its own through its own ignore. Upstream shared
    the one cached per directory path, read through the FIRST subscription's
    ignore and grown by every directory diff, so a later subscription of the
    directory met entries it ignores and failed with a stale errno (`error
    watching <dir>: Undefined error: 0` / `File exists`) or missed its files —
    the supervised runs dir's follow, re-opened per live-run change, died this
    way under bursts of run starts (2026-11-06..08, ~20 dead jobs a day);
  - a failed `subscribe` rolls back what it watched (upstream left it in the
    backend: descriptors held and the tree kept alive — every later open of
    the directory then failed), and reports its real errno; an entry gone
    between the listing and its open is dropped, not a failure;
  - `src/unix/fts.cc`'s `readTree` skips an entry below the root that went
    between the listing and its stat (another process pruning it), or that
    the watcher ignores — upstream failed the open with `No such file or
    directory`;
  - an entry this account may not list or open (EACCES / EPERM — macOS
    privacy protection: `~/.Trash` without Full Disk Access) stays in the
    tree with no descriptor, in `readTree`, `subscribe` and the directory
    diff: heard coming and going by its folder's diff, never written.
    Upstream failed the whole subscription, so no kqueue watch of `~` (the
    engine's `children` depth) could open;
    - **EINTR after a wait is privacy protection too**
      (`src/unix/consent.hh`, shared by `openEntry` and `readTree`): an open
      of a TCC-protected folder (`~/Desktop`, `~/Documents`, `~/Downloads`,
      `~/Movies`, `~/Music`, `~/.Trash`) waits for tccd's consent answer and
      fails EINTR when none comes within ~5 s (tccd busy around sleep /
      DarkWake, or no app it can ask). Measured on macOS 26: a process
      catching every signal saw none, and a second open waited 5 s and
      failed the same. Read as a failure, it failed the children watch of
      `~` and everything riding it (crash-1778578729737-j7mmbv, ~700 since
      2026-05). A signal's EINTR comes at once (an open on a network mount or
      FUSE): an EINTR after at least `CONSENT_WAIT_FLOOR` (1 s) is the
      consent check — listed, never retried — and a faster one a signal: the
      entry's open is retried (4 tries), then fails like any other error;
      fts's listing cannot be retried, so a fast EINTR there fails the
      subscription as before. A folder at the watch's depth is never opened
      (next point), so this wait is met only by a watch that looks into the
      protected folder, or by a protected entry that is no folder. A watch
      ROOTED at such a folder fails, its message naming privacy protection (`failureText`);
  - **a folder at the watch's depth is never opened** (`heardByParent`: each
    entry folder of a `children` watch). Its descriptor told nothing: a
    write in it is dropped (`planDiff`), and its coming and going are its
    parent's diff to tell. Opened all the same, the Files app's watch of `~`
    opened ~/Desktop, ~/Documents, ~/Downloads, ~/Movies and ~/Music one
    after another, each waiting ~5 s for a consent check nobody answered:
    23-26 s per subscribe, 121 s over 8 restarts of main on 2026-12-21
    (report-1797821961-pwxk0f). Measured with those five waits simulated:
    25,876 ms, now 1.0-1.5 ms. What the descriptor did tell, a folder
    REPLACED under the same name within one diff, is told by the **inode**:
    an entry held with no descriptor keeps the one its folder's listing gave
    (`DirEntry::ino`, `d_ino`; a stat's differs at a mount point or a
    firmlink, `/Users`), and a diff that lists another drops the old entry and
    takes the new one (`replaced`), reported as an `update` (`delete` +
    `create` in one batch). The same now tells a socket, a FIFO or an
    unopenable entry replaced, unheard before. No longer heard: a `touch` or
    `chmod` of the entry folder itself (only one that moved its mtime was).
    Limit: FAT32 gives a folder removed and re-made under the same name
    within one diff the same `d_ino`, so that replacement goes unheard
    (APFS and ExFAT do not reuse it);
  - only an entry kqueue's vnode filter can watch is opened, decided by its
    kind before any `open(2)` (`watchableKind`): a regular file, a folder or
    a symlink. A socket (its open fails EOPNOTSUPP — "error
    watching ~/.equin/sockets: Operation not supported on socket" failed the
    whole subscription), a FIFO (its open waits for a writer) and a device
    stay in the tree with no descriptor, like an unopenable one;
  - **an entry is opened as itself (`O_SYMLINK`), never through a link**;
    only the watch's own root is followed (a watch of a link watches the
    folder it names). Upstream's `open(O_EVTONLY)` followed every link, so
    the entry's descriptor was the target's: a children watch of `/` (the
    Files app) heard each file created under /private/var or /private/tmp as
    an update of `/var` / `/tmp` — 442–1,804 `dir-entries` batches a window
    where ≤24 were usual (report-1795708200-s5gx10), each a listing and stat
    recompute, and the delivery probe timed them from the link's ctime (the
    OS install: report-1795610730-j1bceo). A follow (`writesWhileOpen`) of a
    name that is a link hears the link, as its re-read already asks for it
    (`lstat`). `watchDir` answers `Watched` /
    `Unwatched` / `Failed` instead of a bool read with `errno`, so the
    subscribe and the directory diff cannot tell them apart differently —
    and a socket created in a watched folder no longer cuts that diff short;
  - a folder diff (`compareDir`) has no answer to ignore — upstream returned
    `false` partway and `start()` dropped it, so the rest of the diff (other
    creates, every delete) went unreported with no error until the folder
    changed again. Now each outcome is handled where it happens:
    - an entry gone between the listing and its stat or open (ENOENT /
      ENOTDIR — `WatchResult::Gone`) is a race, not a failure: skipped (its
      create and removal cancel out; a tree that held it hears it removed),
      and the diff goes on;
    - the folder itself gone mid-diff (`fdopendir` / `readdir` ENOENT) ends
      the diff quietly: the folder's own descriptor reports its delete,
      which takes its entries with it;
    - anything else — an entry that cannot be stat'ed or watched (EMFILE,
      …), `dup` / `fdopendir` / `readdir` failing — is reported to each
      watcher it leaves behind as an error delivered with the batch
      (`EventList::error`, the channel FSEvents reports dropped events on:
      the engine's `onLost`), the created entry still reported, and the diff
      goes on for the rest; an entry it could not watch stays out of the
      tree, so the next diff of the folder tries it again;
  - each batch is handled in two passes — every delete / rename first, then
    the writes and directory diffs. An atomic rewrite (write a sibling,
    rename it over the file) reports the folder's `NOTE_WRITE` and the old
    file's `NOTE_DELETE` in one batch in either order; diffing first found
    the path still in the tree, then the delete dropped it, so the new file
    was never watched and every later rewrite of it went unheard (measured:
    rounds 2–5 of five rename-overs reported nothing). Now each rewrite
    reports the path (a `delete` and a `create` may land in successive
    batches);
  - **every removal re-diffs its folder** at the end of the batch (once per
    folder, skipped when the batch diffed it already or the folder went
    too). The two passes only cover both events in ONE batch; kevent
    sometimes splits them, the folder's `NOTE_WRITE` first: that diff found
    the old file still in the tree, the delete then dropped the path, and the
    new file went unwatched and unreported until the folder next changed
    (seconds to minutes). Busy backend thread: ~1 rewrite in 10k before, 0
    after. The test forces the split on every rewrite instead of waiting for
    it: its watcher runs in a child whose `kevent` is interposed to hand over
    one event per call (without the rediff: 20 of 20 rewrites missed);
  - a watcher has a **depth** (`opts.depth`, `Watcher::mMaxDepth`: 1 is the
    dir's own entries, absent no limit), part of its identity like its
    ignore. `isIgnored` drops what is deeper; `readTree` never descends into
    a folder at the depth (`FTS_SKIP` after adding it as an entry), and
    `compareDir` never lists one (`seesBelow`). An ignore regex could say
    the same paths but not that a folder needs no listing: fts read every
    entry folder and stat'ed all it held, then dropped it, under the
    backend's lock — 37 s for the children watch of a folder of 44 entries
    holding 690k below them, while every other subscribe and unsubscribe of
    the process (each on a Bun worker-pool thread) waited; and a write in an
    entry folder stat'ed its listing into a tree that wanted none of it. The
    engine's kqueue children watch passes `depth: 1`;
  - **an entry the watcher ignores is never stat'ed**, at open or in a
    folder diff. `readTree` runs fts with `FTS_NOSTAT` (folders are still
    stat'ed to descend; every other entry comes back `FTS_NSOK` and is
    `lstat`'ed only if wanted), and `compareDir` keeps an entry every
    subscription of the tree ignores as a bare name in the tree (no stat, no
    descriptor), so the next diff finds it there. Upstream stat'ed them all
    under the backend's lock: a follow of the runs dir (2 names, ~1,800
    entries) stat'ed every entry on each re-open and again on the first write
    after it. While the vnode cache was recycling thousands of vnodes a
    second and the disk was queueing (5–7 ms a read), that stalled every
    kqueue watcher of the process for 2–6 s after each supervised run's
    start or end (2026-11-25 12:45, 2026-11-26 17:08 and 17:10;
    report-1795610730-j1bceo);
  - `childPrefix` (`DirTree.hh`): the prefix below a path is `path + "/"`
    except for `/` itself (upstream built `//`, so a watch of `/` ignored
    nothing and its diff named entries `//bin`).
- **`src/Watcher.cc`** (every backend): a watcher hands its batch to JS from
  the backend thread that handled it (`Watcher::notify` → `triggerCallbacks`).
  Upstream routed every watcher of the process through ONE debounce thread
  (`Debounce`, no longer compiled): the first change after 500 ms of quiet
  went at once, but while any watch kept hearing changes under 50 ms apart —
  an agent's transcript, a build's log — every watcher's batch waited until
  500 ms after the previous delivery. That was the bulk of main's
  `watch-delivery` (7 days to 2026-11-24: most notices at 95–240 ms, whatever
  the backend), a delay no declaration asked for, under the engine's own
  per-watcher `debounceMs` / `ceilingMs` — the one batching policy now.
  Measured (`kq-marker`-style A/B: overlapping runs in a 1,755-entry dir,
  transcripts appended every 20 ms, markers renamed in, raw delivery): p50
  48 → 31–38 ms, p90 117–131 → 55–66 ms, max 212–229 → 70–73 ms. The cost is
  more, smaller callbacks: 10 files appended every 5 ms reached JS as 169
  batches/s instead of 4/s, for +43 ms of process CPU over 10 s. A batch
  holding only an error goes too (`notify` fires on `hasError()`): a folder
  diff that cannot `dup` / list / stat reports nothing else, and upstream's
  debounce flushed every watcher at once, so it used to ride out with the
  next change anywhere in the process — without that, `onLost` would wait for
  that folder's next change (test: the diff whose `dup` hits EMFILE). Linux
  loads upstream's prebuild and keeps its debounce.
- **`src/macos/FSEventsBackend.cc`** (the FSEvents backend, upstream code
  otherwise):
  - `unsubscribe` stops its stream ON the run loop thread (a performed
    block, waited for), where every stream callback runs. A callback that sees
    its root deleted stops the stream itself, then clears `watcher->state`;
    that stop is an fseventsd RPC (seconds while it is stuck), and the batch
    naming the root is already delivered — so the engine's unsubscribe (it
    closes a watch whose root went at once) stopped and released the same
    stream a second time, from a pool thread, and wrote `watcher->state` from
    two threads: heap corruption, later a bus error in malloc
    (`FSEventsBackend::startStream`; 2026-11-09, twice, both while fseventsd
    was stuck). Reproduced with that stop delayed 300 ms
    (`scripts/stress-root-gone.ts`, malloc checks on: 2 crashes in 3 runs,
    0 in 2 undelayed); with the fix, 0 in 4 delayed runs;
  - the run loop holds a source that never fires, so its thread lives as long
    as the backend: `CFRunLoopRun` returns once the loop has no source, so
    upstream's thread exited when the last stream was unscheduled while the
    backend lived on — a stream scheduled later never delivered (and a
    performed block never ran);
  - `startStream` completes the state (tree, stream) before
    `FSEventStreamStart`: upstream set it after, so a first callback could
    read a null tree.
  - a `MustScanSubDirs` event (fseventsd dropped or coalesced events) is
    reported as the batch's error only (the engine's `onLost`), never as an
    event of its path. Upstream went on to the flag branches, which report a
    path found on disk with no tree entry as a `create`: each drop handed JS
    a made-up create of the stream's root, which the delivery-lag probe
    timed from the root folder's last entry change (minutes of fake lag).
- **`src/Event.hh`** (every backend's event list): a path whose events net
  to created **and** deleted is dropped only if it is gone. One there now
  was replaced — git rewrites a file as unlink + create — and is reported as
  an `update`. Upstream dropped it whatever was on disk, and FSEvents'
  history replay (`getEventsSince`, the file-watcher journal) coalesces a
  rewrite that way: of 161 files a `git checkout` of this repo rewrote, 64–83
  were never named, and a reader catching up from a snapshot (the faceted
  index's checkpoint, the corpus index's boot catch-up) kept their old
  content (2026-11-14). Tested by `shared/journal.test.ts` in file-watcher
  (2,000 files, half rewritten by a checkout: upstream leaves 247 unnamed).
- **`src/Event.hh` + `src/macos/FSEventsBackend.cc`: `atClose`.** An FSEvents
  event whose flags carry `ItemModified` — a content write, which the kernel
  raises when the writer CLOSES the file, its ctime still at the write — is
  handed to JS as `{ path, type, atClose: true }` (whatever `type` parcel
  derived: fseventsd ORs in a creation seconds old, so a close can come as a
  `create`; it also ORs the modification into the path's next events for a
  few seconds, so a rename onto a just-appended file comes marked too — the
  name says why the flag exists, the doc what it carries: `ItemModified`). The file-watcher's delivery-lag probe never times it: timed, a
  file written once and closed 202 s after the watch armed read as 202 s of
  delivery (report-1795720890-syuoyi). No other backend sets it (each reports
  a write at the write). Tested by file-watcher's `engine.test.ts` (FSEvents
  delivery lag) and `delivery-lag.test.ts`.
- **On darwin `index.js` loads `build/Release/watcher.node` and nothing
  else** (same patch). A missing file throws, naming the fix: it used to fall
  back to the prebuilt `@parcel/watcher-darwin-<arch>` package — upstream's
  unpatched code — without a word, whenever an install had dropped the link
  (it re-creates the package) and no build had put it back. On 2026-11-09 an `./equin test` of the file-watcher engine ran
  in a checkout an install had just unlinked: upstream's `start()` diffed a
  directory into `mFdToEntry` with no lock while a `subscribe` on a pool thread
  emplaced into it, the table's node list closed into a cycle, and the backend
  thread spun in its rehash for 31 h (sampled: `compareDir` → `watchDir` →
  `__hash_table::__rehash`; the 3-argument `compareDir` and the loaded
  `watcher-darwin-arm64/watcher.node` both upstream's), the JS thread waiting
  in `~KqueueBackend`. The patched build, checked against invariants over
  `mFdToEntry` / `mSubscriptions` / the trees after every batch, subscribe and
  unsubscribe, held them through the whole engine suite. Other platforms load
  the prebuild, as upstream does.
- **`parcel-watcher-addon`** (`deps/`, a `build` kind of `infra/deps`) compiles
  the patched source — eleven parallel `c++` compiles and a `-bundle` link,
  binding.gyp's darwin sources and defines — against `node-addon-api` (parcel's
  own dependency) and `node-api-headers` (this plugin's). Symbols hidden
  (`-fvisibility=hidden -fvisibility-inlines-hidden`, as node-gyp builds): it
  exports only its Node-API entry points. One process can hold it and the
  prebuild at once (a test run over the engine and this plugin, in a checkout
  never linked), and with default visibility dyld bound one image's async work
  to the other's weak `PromiseRunner::onExecute`. A subscribe that failed there
  aborted the process (SIGABRT ← `__cxa_rethrow` ← `SubscribeRunner::execute`,
  five test processes on 2026-11-09) instead of rejecting. Identity: the patch,
  the declaration, this `package.json`, `$CXX --version`. ~20 s of CPU, once
  per machine per identity. No host admission: it is awaited inside `build`,
  which holds its grant. It refuses unpatched source (a `node_modules` from
  before the patch) rather than ship upstream's leak under its name.
- **Every install links it** (`provision/`, run by the root `postinstall` on
  every `bun install`: `./equin install` in a new worktree, the CLI
  bootstrap's `ensureDeps`, a hand-typed one). An install that re-creates the
  package (a patch or version change, a fresh checkout) drops
  `build/Release/`, so the addon must come back in the same step — it exists
  wherever the package does, and a missing one is a real bug. The provision
  runs `scripts/link-addon.ts` in a child: linking ensures the deps-engine
  dependency (a `cli` concern), which a provision may not import, and the bare
  script takes no install lock (no deadlock on the one `ensureDeps` holds).
  The same script, run with `./equin run`, is the recovery the `index.js`
  error names.

  Not a per-command call: the first fix (0e701ee320) linked it from
  `./equin test` / `./equin run`, a list that missed every other process
  loading the watcher — `./equin await`, and a hand-run `./equin build`
  itself, whose parent follows its child's transcript with the watcher
  (`runAttached`) before the child relinks. From 16:29 to the follow-up on
  2026-11-10, every checkout that reinstalled (the patch change made each one
  reinstall) could not build at all.
- **`linkParcelWatcherAddon`** (`cli/`): what the script runs, and what
  `./equin build` runs again right after its install (stage 1), as this
  plugin's `dependencies` build step (`build-step/`) — refreshing an
  addon whose identity moved without the package being re-created (this
  plugin's declaration or `package.json`, `$CXX`). It ensures the dependency and copies it
  (clone + rename, atomic) into the checkout's
  `@parcel/watcher/build/Release/`. Every build does it: an install that
  re-creates the package drops the copy. A copy, not a symlink, so the deps
  sweep removing an old identity cannot leave a checkout loading nothing. A
  failed compile fails the build.

- **Release bundles** (`bundle: { optional }`, `targets`: darwin, either
  arch — clang's `-arch` from the target, one macOS SDK; `-mmacosx-version-min=11.0`,
  upstream's floor, else the build host's SDK version is stamped and an older
  Mac refuses to load it): `./equin release`
  seals it for a darwin target like any `bundle` dependency, and vendors the
  sealed file as the bundle's `parcel-watcher/watcher.node` (what the launcher
  points `EQUIN_PARCEL_WATCHER_NODE` at). A linux target leaves it out, recorded
  in `deps.sealed.json` with why, and vendors upstream's prebuild. A failed
  compile fails a darwin release; a declaration that lost `bundle` fails every
  one, rather than ship the leaking prebuild silently.

- **FSEvents marks a folder renamed in** (`arrivedDir: true`): an event
  with ItemRenamed whose path is a directory when the batch is read. FSEvents
  never names what such a folder holds, so the file-watcher engine walks it
  on a watch filtered by extension (its `createFolderArrivals`).

Not covered: Linux runs
inotify, which this does not touch. When upstream ships a fix: bump, then drop the
patch, this plugin and its call in `build` (Backlog page entry).

Test: `deps/internal/parcel-addon.test.ts` loads the built addon directly and
counts `/dev/fd` — 40 followed files gone, a watched directory renamed away
and one deleted, a path two nested watches hold — and checks the events a
removed directory and one recreated in its place report. A folder renamed away from an
outer watch leaves the watches rooted below it whole (the patch before: their
unsubscribe left 9 descriptors open), and once the path is re-created the
inner watch's stale root going leaves the outer watch's new folder alone
(scoped by path, not descriptor: the outer lost it). Upstream fails the
three descriptor cases
(after the 40 followed files go it still holds 41–64 descriptors over the
baseline, varying run to run; patched: exactly 1, the directory's). In a child,
it loads the addon beside the prebuild in both orders: a failed subscribe
rejects (the default-visibility build aborted). A folder diff that cannot
watch a created entry (EMFILE, in a child) reports every create and the loss
(upstream: the creates after it, and no error); entries vanishing mid-diff
report none. A subscribe, or a folder diff, whose stats are slow (an interposed libc,
in a child) leaves a watcher of another folder hearing its writes.
Measurements: [`research/2026-11-06-infra-parcel-kqueue-fd-leak.md`](../../../../../../research/2026-11-06-infra-parcel-kqueue-fd-leak.md).

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: @parcel/watcher's native addon built from the repo's patched source (its kqueue backend closes the descriptor of a watched file that is deleted or renamed): the parcel-watcher-addon build dependency, and the step ./equin build runs to copy it into the checkout's @parcel/watcher when the installed bytes differ.
- Cli:
  - Uses: `infra/jobs/supervised-job.cliExecContext`
  - Exports (values): `linkParcelWatcherAddon`
- Deps:
  - Uses:
    - `infra/deps.defineDep`
    - `infra/deps.DepTarget`
    - `infra/deps/build.build`
  - Exports (values):
    - `parcelWatcherAddon`
    - `parcelWatcherPackageDir`
- Cross-plugin:
  - Imported by: `framework/cli/release`

<!-- AUTOGENERATED:END -->
