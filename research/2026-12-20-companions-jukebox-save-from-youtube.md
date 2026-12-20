# Save a YouTube song to the Jukebox from the Chrome extension

Task: task-1797768935-w4a53w. Prototype: proto-1797768962-37a87x (`surface=popup`).

## Context

The user listens on YouTube and wants to save what is playing into the Jukebox
without leaving the page. Today the only way is to copy the link, open the
Jukebox Inbox and paste it; the song then arrives with YouTube's raw title
("Artist – Song (Official Audio)") and no artist.

Chosen by the user from the prototype: the **popup** surface, with **whole
album / playlist save** and **tags suggested from the artist's other songs**.
Declined: the in-page button, "Play next", and the ⌘J shortcut.

Outcome: on a YouTube watch page, the extension popup shows a **Jukebox**
section (after Wish) offering the song — cleaned title and artist, editable,
suggested tags, one button that says where it goes — and, when the page is in
a playlist, the whole list with per-track checkboxes.

## Not in this change

- **Toolbar badge** (the ＋ / ✓ on the icon in the mock). The service worker
  cannot ask equin anything: only pages framed on the equin origin are the
  owner, and the worker has none outside a recording. A badge that knows
  "already saved" before the popup opens needs a standing owner channel for
  the worker (the same missing piece the shortcut needed), and the badge has
  one owner today (the recorder's `paintBadge`, global, not per tab). Parked
  (Parking page) rather than built half-true.
- **Cleaning titles in the Inbox's own "add by link"**: the parser lands in
  `library-core/core` so it can adopt it, but that form is left as is.
- **Look**: the section is drawn with the companion panel's own parts
  (`PanelSection`, `Row`, `PanelTile`, chips) so it sits with Wish and Record;
  the mock is followed for structure, states and words, not pixel for pixel
  (it cannot be compared: the panel only renders inside the extension).

## Design

### 1. `library-core` — what the Jukebox gains (usable by any surface)

`plugins/apps/plugins/jukebox/plugins/library-core/`

- **`core/internal/video-title.ts`** (new, pure, tested): `songOfVideo({ title,
  channel }) → { title, artist | null }`.
  - Strips noise in brackets / parens: official (music) video / audio /
    lyric(s) video / visualizer / HD / 4K / remaster notes; keeps "(feat. …)",
    "(Live at …)", "(… Remix)".
  - Splits `Artist - Title` (also `–`, `—`, `|`, and `Artist "Title"`).
  - No split: artist = the channel without " - Topic" / "VEVO" / "Official";
    `null` when the channel says nothing.
- **`core/internal/tag-suggestions.ts`** (new, pure, tested):
  `suggestTagsForArtist(shape, artistId, max = 3)` — the artist's tags from
  `jukeboxLibraryShape` (already `tags: [{id, songs}]` per artist), most songs
  first. The artist is found by `artistKey(name)` among `useJukeboxArtists()`;
  when the parser found none, the existing `suggestArtist` (title against
  known artists) fills it.
- **`addSong` body** (`core/internal/endpoints.ts`, `server/internal/songs-repo.ts`):
  - `originalTitle?` — YouTube's raw title, kept when the cleaned one differs.
  - A song added **with tags is filed** (`inbox: tags.length === 0`): the
    result's doc becomes "added, in the inbox unless tagged". No caller sends
    tags today (the Inbox form sends the link alone), so nothing changes for it.
- **`addSongs`** (new endpoint, `POST /api/jukebox/songs/batch`): `{ songs:
  cappedList({ url, title, artist?, originalTitle? }, max 200), tags? }` →
  `{ added: Song[], alreadySaved: Song[] }`, one transaction, built on the same
  insert as `addSong` (extract the row insert so both share it).
  **`deleteSongs`** (`POST /api/jukebox/songs/delete`, ids capped 200) for the
  album's Undo. Hooks `useAddSongs` / `useDeleteSongs` beside the existing ones.
- **`jukebox.youtube-list`** (new on-demand `liveValue`, query `{ listId }`):
  `{ kind: "read", title, channel, items: cappedList({ videoId, title,
  channel, durationSec | null }, max 200), truncated }` | `{ kind:
  "unavailable", reason }`. Declared and served exactly as
  `jukebox.video-search` is (find-video: same yt-dlp dependency, same
  on-demand shape).

### 2. `integrations/youtube` — read a playlist

`plugins/integrations/plugins/youtube/`

- **`core`**: `youtubeListId(url)` — the `list=` of a watch / playlist URL;
  `null` for none and for a Mix (`RD…`, endless and personal — `youtubeMixList`
  already names that prefix). Tested beside `video-id.test.ts`.
- **`python/youtube_audio/playlist.py`** + **`server/internal/playlist.ts`**
  (`readPlaylist(listId, exec)`), copying `lengths.py` / `lengths.ts`: a flat
  extraction (`extract_flat`, nothing downloaded, one page per 100 entries),
  the output zod-parsed, a session refusal (bot check, network) thrown, a
  private / deleted list answered as `unavailable`.

### 3. The section — `companions/browser-extension/plugins/jukebox` (new leaf)

Same shape as `plugins/wish` and `plugins/mobile-view` (a leaf here, so the
Jukebox never imports the extension): `web/index.ts` contributes
`BrowserExtension.Section({ id: "jukebox", label: "Jukebox", component })`,
and `config/companions/browser-extension/section.jsonc` gains
`companions.browser-extension.jukebox:jukebox` after Wish.

No bridge or shell change: everything is read from `host.tab.url` (already
given) and from equin.

- **Absent** (returns `null`) unless `youtubeVideoId(tab.url)` reads a video.
- **Reads**: `jukeboxVideoNames({ ids: [id] })` (title + channel through
  oEmbed, already served) → `songOfVideo`; `jukeboxSongs` where `youtubeId in
  [id]` → already saved?; artists + library shape → suggested tags;
  `useJukeboxTags()` for names. Loading draws the panel's loading row, never
  an empty form.
- **Not saved**: thumbnail (`youtubeThumbnailUrl`), title and artist as
  inline-editable fields, suggested tags as toggle chips plus "＋ Tag" opening
  the tag-tree picker **inline** (`TagPickerPanel`, with create — a popover
  would be clipped by the popup's height), and the button: "Save to Inbox" /
  "Save to Dream pop, Late night". Saves the canonical `youtubeWatchUrl(id)`,
  so the same video is one song whatever link form the tab had.
- **Saved / already saved**: derived from the live song row, so it is the
  same view after saving and on reopening: "Saved to Inbox" / "Filed under …"
  / "In your Jukebox · saved <date>", the chips now editing the song's tags
  (`updateSong`, `inbox: false` once it has one), **Open in Jukebox** (the
  song's artist pane, else the Inbox; a new tab through `host.openTab`) and
  **Undo** right after a save / **Remove** on an older song (`deleteSong`).
- **Album** — only when `youtubeListId(tab.url)` is not null: a "This song |
  List · N" switch (the count once `jukebox.youtube-list` answered). The list
  view: its title and channel, each track with a checkbox, the ones already in
  the library (one `jukeboxSongs` read by `youtubeId in ids`) marked "In
  Jukebox" and not selectable, the same tag chips, "Save 9 songs to …"
  (`addSongs`, each track through `songOfVideo`), then "9 songs saved · 2 were
  already in your Jukebox" with Open in Jukebox and Undo (`deleteSongs` of
  what this save added). A list YouTube would not give says so in place of
  the tracks; "This song" still works.

## Order of work

One conversation, two steps, each built and checked before the next:

1. Song: parser, tag suggestions, `addSong` changes, the section's song view.
2. Album: `youtubeListId`, `readPlaylist`, `jukebox.youtube-list`,
   `addSongs` / `deleteSongs`, the list view.

Docs: the new plugin's `CLAUDE.md`, a "Jukebox" paragraph in
`browser-extension/CLAUDE.md`, `library-core` and `integrations/youtube` notes
for the new reads and writes.

## Verification

- Unit: `video-title.test.ts` (a table of real title shapes: "A - B (Official
  Video)", "B (feat. C)", topic channels, no dash, `|`, quotes, live / remix
  kept), `tag-suggestions.test.ts`, `youtubeListId` cases, the `addSong`
  filed-when-tagged rule and `addSongs` (added vs already saved) against the
  DB test fixture, the playlist output schema.
- e2e `plugins/companions/plugins/browser-extension/plugins/jukebox/e2e/save-probe.ts`,
  on the `popup-probe.ts` template (the built shell loaded unpacked, a tab on a
  YouTube watch URL with a `list=`, the popup's frame driven): the section
  shows the cleaned title and artist → Save → the song is in the worktree DB
  (`query_db`) with artist and `originalTitle` → reopen shows "In your
  Jukebox" → Undo removes it; then List → the tracks → Save → count added,
  already-saved ones skipped. It asks YouTube for real (oEmbed, one flat list
  read), like find-video's e2e.
- `./equin build`, `./equin check`, `./equin test` on the touched plugins,
  then by hand in the real popup on the user's album URL
  (`…watch?v=kG_2eWVZ1Uc&list=OLAK5uy_…`).
- Then `./equin push -m "…"` (asked by the user: "Then push").
