import { useEffect, useState, type KeyboardEvent, type ReactNode } from "react";
import { PanelSection } from "@plugins/companions/plugins/panel/web";
import {
  useExtensionHost,
  type ExtensionHost,
} from "@plugins/companions/plugins/browser-extension/web";
import { useLive } from "@plugins/network/plugins/live/web";
import { useEndpointMutation } from "@plugins/infra/plugins/endpoints/web";
import { useLatestRef } from "@plugins/primitives/plugins/latest-ref/web";
import {
  youtubeListId,
  youtubeThumbnailUrl,
  youtubeWatchUrl,
} from "@plugins/integrations/plugins/youtube/core";
import {
  jukeboxYoutubeList,
  readYoutubeList,
  YOUTUBE_LIST_MAX,
  type YoutubeList,
  type YoutubeListItem,
} from "@plugins/apps/plugins/jukebox/plugins/youtube-list/core";
import {
  artistKey,
  jukeboxLibraryShape,
  jukeboxSongs,
  jukeboxTagIdKind,
  jukeboxTagTree,
  jukeboxVideoNames,
  songOfVideo,
  suggestArtist,
  suggestTagsForArtist,
  type JukeboxArtist,
  type JukeboxSong,
  type JukeboxTag,
  type LibraryShape,
} from "@plugins/apps/plugins/jukebox/plugins/library-core/core";
import {
  useAddSong,
  useAddSongs,
  useDeleteSong,
  useDeleteSongs,
  useJukeboxArtists,
  useJukeboxTags,
  useUpdateSong,
} from "@plugins/apps/plugins/jukebox/plugins/library-core/web";
import { TagPickerPopover } from "@plugins/tag-tree/plugins/picker/web";
import { useDateFormatter } from "@plugins/fields/plugins/date/plugins/format/web";
import { transient } from "@plugins/primitives/plugins/kept-state/core";
import { Loading } from "@plugins/primitives/plugins/loading/web";
import {
  Row,
  RowIsland,
} from "@plugins/primitives/plugins/css/plugins/row/web";
import { Line } from "@plugins/primitives/plugins/css/plugins/line/web";
import {
  Fill,
  fillClasses,
} from "@plugins/primitives/plugins/css/plugins/fill/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Cluster } from "@plugins/primitives/plugins/css/plugins/cluster/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { rigidClass } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import {
  SegmentedControl,
  ToggleChip,
} from "@plugins/primitives/plugins/css/plugins/toggle-chip/web";
import { CheckboxIndicator } from "@plugins/primitives/plugins/css/plugins/selection-indicator/web";
import {
  Button,
  ControlSizeProvider,
  Input,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import { songPlacePath } from "../internal/song-place";
import { videoOfTab, videoTitleOfTab } from "../internal/tab-video";

const icons = {
  add: symbol("add"),
  saved: symbol("check-circle"),
  have: symbol("check"),
};

// The song's title and artist read as text and edit in place: no box, only
// the base focus ring while the caret is in one (the panel's rows are text,
// not a form).
const songFieldClass =
  "w-full rounded-sm bg-transparent placeholder:text-muted-foreground";

/**
 * A block of the section that is not a row to press: a form, chips, a button,
 * a note. It sits on the rows' rail (a `Row`'s own inset) and, its body being
 * an island, never lights up under the pointer the way a pressable row does.
 */
function Block({ children }: { children: ReactNode }) {
  return (
    <Row>
      <RowIsland className={fillClasses("x")}>{children}</RowIsland>
    </Row>
  );
}

type PresentHost = Extract<ExtensionHost, { kind: "present" }>;

/**
 * The extension's Jukebox section (`BrowserExtension.Section` "jukebox"): on
 * a YouTube video, the song the tab plays, offered for the Jukebox — or shown
 * as saved when the library already holds that video. Absent on any other
 * page.
 */
export function JukeboxSection() {
  const host = useExtensionHost();
  if (host.kind !== "present" || host.tab === null) return null;
  const videoId = videoOfTab(host.tab.url);
  if (videoId === null) return null;
  const listId = youtubeListId(host.tab.url);
  const song = (
    <VideoBody videoId={videoId} tabTitle={host.tab.title} host={host} />
  );
  return (
    <PanelSection label="Jukebox">
      {listId === null ? (
        song
      ) : (
        <SongOrList listId={listId} host={host} song={song} />
      )}
    </PanelSection>
  );
}

/**
 * On a video played from a playlist (an album is one): this song, or the
 * whole list. The list is asked of YouTube as the section opens, so the
 * switch can say how many videos it holds.
 */
function SongOrList({
  listId,
  host,
  song,
}: {
  listId: string;
  host: PresentHost;
  song: ReactNode;
}) {
  const [scope, setScope] = useState<"song" | "list">("song");
  const state = useLive(jukeboxYoutubeList, { listId });
  const start = useEndpointMutation(readYoutubeList, {
    meta: { suppressError: true },
  });
  const startRef = useLatestRef(start);
  const [startError, setStartError] = useState<string | null>(null);
  const read = (refresh: boolean) => {
    const s = startRef.current;
    if (s.kind === "unavailable") return;
    setStartError(null);
    s.mutateAsync({ body: { listId, refresh } }).catch((err: unknown) =>
      setStartError(errorText(err)),
    );
  };
  const readRef = useLatestRef(read);
  useEffect(() => readRef.current(false), [listId, readRef]);

  if (state.status === "error") throw state.error;
  if (state.status === "loading") return <Loading variant="rows" count={4} />;
  const answer = state.data;
  const list =
    answer.kind === "read"
      ? answer.list
      : answer.kind === "reading"
        ? answer.previous
        : null;
  return (
    <Stack gap="none">
      <Block>
        <ControlSizeProvider size="sm">
          <SegmentedControl
            variant="track"
            label="What to save"
            value={scope}
            onChange={setScope}
            options={[
              { id: "song", label: "This song" },
              {
                id: "list",
                label: list === null ? "List" : `List · ${list.items.length}`,
              },
            ]}
          />
        </ControlSizeProvider>
      </Block>
      {scope === "song" ? (
        song
      ) : list !== null ? (
        <ListBody key={listId} list={list} host={host} />
      ) : start.kind === "unavailable" ? (
        <Note tone="muted">
          Reading a playlist needs equin running on your computer.
        </Note>
      ) : startError !== null || answer.kind === "failed" ? (
        <Row
          actions={
            <ControlSizeProvider size="sm">
              <Button variant="ghost" onClick={() => read(true)}>
                Try again
              </Button>
            </ControlSizeProvider>
          }
          actionsAlwaysVisible
        >
          <Text variant="caption" tone="destructive">
            {startError ?? (answer.kind === "failed" ? answer.error : "")}
          </Text>
        </Row>
      ) : (
        <Loading variant="rows" count={4} />
      )}
    </Stack>
  );
}

function Note({
  tone,
  children,
}: {
  tone: "muted" | "destructive";
  children: ReactNode;
}) {
  return (
    <Block>
      <Text variant="caption" tone={tone}>
        {children}
      </Text>
    </Block>
  );
}

function VideoBody({
  videoId,
  tabTitle,
  host,
}: {
  videoId: string;
  tabTitle: string;
  host: PresentHost;
}) {
  const names = useLive(jukeboxVideoNames, { ids: [videoId] });
  const songs = useLive(jukeboxSongs, {
    where: { youtubeId: { in: [videoId] } },
    limit: 1,
  });
  const artists = useJukeboxArtists();
  const shape = useLive(jukeboxLibraryShape);
  const tags = useJukeboxTags();
  /** The song this popup saved: its banner says where it went, and offers Undo. */
  const [savedHere, setSavedHere] = useState<string | null>(null);

  // A broken read throws to the section's error boundary.
  if (names.status === "error") throw names.error;
  if (songs.status === "error") throw songs.error;
  if (artists.status === "error") throw artists.error;
  if (shape.status === "error") throw shape.error;
  if (tags.status === "error") throw tags.error;
  if (
    names.status === "loading" ||
    songs.status === "loading" ||
    artists.status === "loading" ||
    shape.status === "loading" ||
    tags.status === "loading"
  ) {
    return <Loading variant="rows" count={3} />;
  }
  const library: Library = {
    artists: artists.data,
    shape: shape.data,
    tags: tags.data,
  };
  const song = songs.data[0];
  if (song !== undefined) {
    return (
      <SavedSong
        song={song}
        videoId={videoId}
        library={library}
        savedHere={savedHere === song.id}
        host={host}
      />
    );
  }
  const named = names.data.names.find((n) => n.videoId === videoId);
  return (
    <NewSong
      // A draft is one video's: another video starts from its own names.
      key={videoId}
      videoId={videoId}
      video={named ?? { title: videoTitleOfTab(tabTitle), channel: "" }}
      library={library}
      onSaved={setSavedHere}
    />
  );
}

interface Library {
  artists: readonly JukeboxArtist[];
  shape: LibraryShape;
  tags: readonly JukeboxTag[];
}

/** The known artist a draft is by: the one named, else one named in its title. */
function knownArtist(
  library: Library,
  title: string,
  artist: string,
): JukeboxArtist | null {
  const key = artistKey(artist);
  if (key !== "") {
    return library.artists.find((a) => a.nameKey === key) ?? null;
  }
  return (
    suggestArtist({ title, artistId: null }, library.artists)?.artist ?? null
  );
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// ── A video not saved yet ────────────────────────────────────────────────────

function NewSong({
  videoId,
  video,
  library,
  onSaved,
}: {
  videoId: string;
  video: { title: string; channel: string };
  library: Library;
  onSaved: (songId: string) => void;
}) {
  const guess = songOfVideo(video);
  const [title, setTitle] = useState(guess.title);
  const [artist, setArtist] = useState(guess.artist ?? "");
  const [picked, setPicked] = useState<readonly string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const add = useAddSong();

  const known = knownArtist(library, title, artist);
  const suggested = suggestTagsForArtist(library.shape, known?.id ?? null);
  const canSave = title.trim() !== "";
  const save = (): Promise<void> => {
    if (!canSave) return Promise.resolve();
    setError(null);
    return add
      .mutateAsync({
        body: {
          // The watch link, whatever form the tab's had: one video, one song.
          url: youtubeWatchUrl(videoId),
          title: title.trim(),
          originalTitle: video.title,
          ...(artist.trim() === "" ? {} : { artist: artist.trim() }),
          tags: picked.map((id) => jukeboxTagIdKind.key(id)),
        },
      })
      .then(
        (result) => {
          if (result.kind === "added") onSaved(result.song.id);
        },
        (err: unknown) => setError(errorText(err)),
      );
  };
  const saveOnEnter = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    void save();
  };
  return (
    <Stack gap="none">
      <Block>
        <Stack direction="row" gap="sm" align="center">
          <Thumbnail videoId={videoId} />
          <Fill>
            <Stack gap="none">
              <Input
                bare
                aria-label="Title"
                placeholder="Title"
                className={`${songFieldClass} text-label font-semibold`}
                keep={transient(
                  "a draft of the song being saved from this tab",
                )}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                onKeyDown={saveOnEnter}
              />
              <Input
                bare
                aria-label="Artist"
                placeholder="Artist"
                className={`${songFieldClass} text-caption text-muted-foreground focus:text-foreground`}
                keep={transient(
                  "a draft of the song being saved from this tab",
                )}
                value={artist}
                onChange={(e) => setArtist(e.target.value)}
                onKeyDown={saveOnEnter}
              />
            </Stack>
          </Fill>
        </Stack>
      </Block>
      <Block>
        <TagChips
          tags={library.tags}
          suggested={suggested}
          picked={picked}
          onToggle={(id) =>
            setPicked((now) =>
              now.includes(id) ? now.filter((t) => t !== id) : [...now, id],
            )
          }
        />
      </Block>
      <Block>
        <Fill>
          <Stack gap="2xs">
            <Button onClick={save} disabled={!canSave}>
              {`Save to ${placeWords(library.tags, picked)}`}
            </Button>
            {error !== null && (
              <Text variant="caption" tone="destructive">
                {error}
              </Text>
            )}
          </Stack>
        </Fill>
      </Block>
    </Stack>
  );
}

// ── A video the library holds ────────────────────────────────────────────────

function SavedSong({
  song,
  videoId,
  library,
  savedHere,
  host,
}: {
  song: JukeboxSong;
  videoId: string;
  library: Library;
  savedHere: boolean;
  host: PresentHost;
}) {
  const format = useDateFormatter();
  const update = useUpdateSong();
  const remove = useDeleteSong();
  const [error, setError] = useState<string | null>(null);
  const suggested = suggestTagsForArtist(library.shape, song.artistId);
  const setTags = (next: readonly string[]) => {
    setError(null);
    update
      .mutateAsync({
        params: { id: song.id },
        body: {
          tags: next.map((id) => jukeboxTagIdKind.key(id)),
          // A tag files it; taking the last one off leaves it where it is.
          ...(next.length > 0 ? { inbox: false } : {}),
        },
      })
      .catch((err: unknown) => setError(errorText(err)));
  };
  const openTab = host.openTab;
  return (
    <Stack gap="none">
      <Row icon={<Icon icon={icons.saved} className="text-success" />}>
        <Stack gap="none">
          <Line>
            <Text>
              {savedHere
                ? song.tags.length > 0
                  ? `Filed under ${placeWords(library.tags, song.tags)}`
                  : "Saved to Inbox"
                : "In your Jukebox"}
            </Text>
          </Line>
          {!savedHere && (
            <Line>
              <Text variant="caption" tone="muted">
                {`Saved ${format.date(new Date(song.addedAt), { year: "always" })}` +
                  (song.inbox ? " · in your inbox" : "")}
              </Text>
            </Line>
          )}
        </Stack>
      </Row>
      <Block>
        <Stack direction="row" gap="sm" align="center">
          <Thumbnail videoId={videoId} />
          <Fill>
            <Stack gap="none">
              <Line>
                <Text variant="label">{song.title}</Text>
              </Line>
              <Line>
                <Text variant="caption" tone="muted">
                  {song.artist ?? "Unknown artist"}
                </Text>
              </Line>
            </Stack>
          </Fill>
        </Stack>
      </Block>
      <Block>
        <TagChips
          tags={library.tags}
          suggested={suggested}
          picked={song.tags}
          onToggle={(id) =>
            setTags(
              song.tags.includes(id)
                ? song.tags.filter((t) => t !== id)
                : [...song.tags, id],
            )
          }
        />
      </Block>
      <Block>
        <Fill>
          <Stack gap="2xs">
            <Cluster gap="xs">
              {openTab !== null && (
                <Button
                  variant="secondary"
                  onClick={() =>
                    openTab(
                      new URL(songPlacePath(song), window.location.origin).href,
                    )
                  }
                >
                  Open in Jukebox
                </Button>
              )}
              <Button
                variant="ghost"
                onClick={() =>
                  remove
                    .mutateAsync({ params: { id: song.id } })
                    .catch((err: unknown) => setError(errorText(err)))
                }
              >
                {savedHere ? "Undo" : "Remove"}
              </Button>
            </Cluster>
            {error !== null && (
              <Text variant="caption" tone="destructive">
                {error}
              </Text>
            )}
          </Stack>
        </Fill>
      </Block>
    </Stack>
  );
}

// ── Shared parts ─────────────────────────────────────────────────────────────

function Thumbnail({ videoId }: { videoId: string }) {
  return (
    <img
      src={youtubeThumbnailUrl(videoId, "mq")}
      alt=""
      className={`${rigidClass()} aspect-video w-20 rounded-sm object-cover`}
    />
  );
}

/** "Inbox" with no tag, else the tags' names: where a save goes. */
function placeWords(
  tags: readonly JukeboxTag[],
  picked: readonly string[],
): string {
  if (picked.length === 0) return "Inbox";
  return picked
    .map((id) => tags.find((t) => t.id === id)?.name ?? "a deleted tag")
    .join(", ");
}

/**
 * The tags offered and picked: the suggested ones and every picked one as
 * chips (on = picked), then "Tag" opening the whole tree.
 */
function TagChips({
  tags,
  suggested,
  picked,
  onToggle,
}: {
  tags: readonly JukeboxTag[];
  suggested: readonly string[];
  picked: readonly string[];
  onToggle: (tagId: string) => void;
}): ReactNode {
  const shown = [...new Set([...suggested, ...picked])].flatMap((id) => {
    const tag = tags.find((t) => t.id === id);
    return tag === undefined ? [] : [tag];
  });
  return (
    <ControlSizeProvider size="sm">
      <Cluster gap="xs">
        {shown.map((tag) => (
          <ToggleChip
            key={tag.id}
            variant="tinted"
            active={picked.includes(tag.id)}
            onClick={() => onToggle(tag.id)}
          >
            {tag.name}
          </ToggleChip>
        ))}
        <TagPickerPopover
          tree={jukeboxTagTree}
          selected={[...picked]}
          closeOnPick={false}
          onPick={(id) => {
            if (id !== null) onToggle(id);
          }}
          trigger={
            <Button variant="dashed">
              <Icon icon={icons.add} />
              Tag
            </Button>
          }
        />
      </Cluster>
    </ControlSizeProvider>
  );
}

// ── A whole playlist ─────────────────────────────────────────────────────────

/** "4:12" / "1:02:03"; "" when YouTube gave no length. */
function lengthWords(sec: number | null): string {
  if (sec === null) return "";
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${rest}` : `${m}:${rest}`;
}

/** An album's playlist is named "Album - <name>" by YouTube. */
function listName(list: YoutubeList): string {
  return list.title.replace(/^Album\s+-\s+/, "") || "Playlist";
}

function ListBody({ list, host }: { list: YoutubeList; host: PresentHost }) {
  const ids = list.items.map((i) => i.videoId);
  const songs = useLive(jukeboxSongs, {
    where: { youtubeId: { in: ids } },
    limit: YOUTUBE_LIST_MAX,
  });
  const tags = useJukeboxTags();
  const addAll = useAddSongs();
  const removeAll = useDeleteSongs();
  /** The videos left out of the save (every other one not yet a song is in). */
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [picked, setPicked] = useState<readonly string[]>([]);
  /** What this popup's save did: its banner, and what Undo deletes. */
  const [saved, setSaved] = useState<{
    added: readonly { id: string; inbox: boolean; artistId: string | null }[];
    already: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (songs.status === "error") throw songs.error;
  if (tags.status === "error") throw tags.error;
  if (songs.status === "loading" || tags.status === "loading") {
    return <Loading variant="rows" count={4} />;
  }
  const have = new Set(songs.data.flatMap((s) => s.youtubeId ?? []));
  const toSave = list.items.filter(
    (i) => !have.has(i.videoId) && !left.has(i.videoId),
  );
  const save = (): Promise<void> => {
    setError(null);
    return addAll
      .mutateAsync({
        body: {
          songs: toSave.map((item) => songBodyOf(item)),
          tags: picked.map((id) => jukeboxTagIdKind.key(id)),
        },
      })
      .then(
        (result) =>
          setSaved({
            added: result.added,
            already: have.size + result.alreadySaved.length,
          }),
        (err: unknown) => setError(errorText(err)),
      );
  };
  const undo = (added: readonly { id: string }[]): Promise<void> => {
    setError(null);
    return removeAll
      .mutateAsync({ body: { ids: added.map((song) => song.id) } })
      .then(
        () => setSaved(null),
        (err: unknown) => setError(errorText(err)),
      );
  };
  const openTab = host.openTab;
  const first = saved?.added[0];
  return (
    <Stack gap="none">
      {saved !== null && (
        <Row icon={<Icon icon={icons.saved} className="text-success" />}>
          <Stack gap="none">
            <Line>
              <Text>
                {`${countWords(saved.added.length)} ${
                  picked.length > 0
                    ? `filed under ${placeWords(tags.data, picked)}`
                    : "saved to Inbox"
                }`}
              </Text>
            </Line>
            {saved.already > 0 && (
              <Line>
                <Text variant="caption" tone="muted">
                  {`${saved.already} ${saved.already === 1 ? "was" : "were"} already in your Jukebox`}
                </Text>
              </Line>
            )}
          </Stack>
        </Row>
      )}
      <Block>
        <Stack gap="none">
          <Line>
            <Text variant="label">{listName(list)}</Text>
          </Line>
          <Line>
            <Text variant="caption" tone="muted">
              {[
                list.channel,
                list.truncated
                  ? `first ${list.items.length} videos`
                  : countWords(list.items.length, "video"),
              ]
                .filter((part) => part !== "")
                .join(" · ")}
            </Text>
          </Line>
        </Stack>
      </Block>
      {/* eslint-disable-next-line data-view/no-adhoc-row-list -- a picker: the videos of a YouTube list ticked to be saved, none of them a record of the app yet */}
      {list.items.map((item) => {
        const saving = !have.has(item.videoId) && !left.has(item.videoId);
        return have.has(item.videoId) ? (
          <Row
            key={item.videoId}
            size="sm"
            icon={<Icon icon={icons.have} className="text-success" />}
            actions={
              <Text variant="caption" tone="muted">
                In Jukebox
              </Text>
            }
            actionsAlwaysVisible
          >
            <Text tone="muted">{songOfVideo(item).title}</Text>
          </Row>
        ) : (
          <Row
            key={item.videoId}
            size="sm"
            role="checkbox"
            aria-checked={saving}
            disabled={saved !== null}
            onClick={() =>
              setLeft((now) => {
                const next = new Set(now);
                if (!next.delete(item.videoId)) next.add(item.videoId);
                return next;
              })
            }
            icon={<CheckboxIndicator checked={saving} />}
            actions={
              <Text variant="caption" tone="muted">
                {lengthWords(item.durationSec)}
              </Text>
            }
            actionsAlwaysVisible
          >
            <Text>{songOfVideo(item).title}</Text>
          </Row>
        );
      })}
      {saved === null && (
        <Block>
          <TagChips
            tags={tags.data}
            suggested={[]}
            picked={picked}
            onToggle={(id) =>
              setPicked((now) =>
                now.includes(id) ? now.filter((t) => t !== id) : [...now, id],
              )
            }
          />
        </Block>
      )}
      <Block>
        <Fill>
          <Stack gap="2xs">
            {saved === null ? (
              <Button onClick={save} disabled={toSave.length === 0}>
                {toSave.length === 0
                  ? have.size === list.items.length
                    ? "Every song is in your Jukebox"
                    : "No song picked"
                  : `Save ${countWords(toSave.length)} to ${placeWords(tags.data, picked)}`}
              </Button>
            ) : (
              <Cluster gap="xs">
                {openTab !== null && first !== undefined && (
                  <Button
                    variant="secondary"
                    onClick={() =>
                      openTab(
                        new URL(songPlacePath(first), window.location.origin)
                          .href,
                      )
                    }
                  >
                    Open in Jukebox
                  </Button>
                )}
                {saved.added.length > 0 && (
                  <Button variant="ghost" onClick={() => undo(saved.added)}>
                    Undo
                  </Button>
                )}
              </Cluster>
            )}
            {error !== null && (
              <Text variant="caption" tone="destructive">
                {error}
              </Text>
            )}
          </Stack>
        </Fill>
      </Block>
    </Stack>
  );
}

/** "1 song", "9 songs". */
function countWords(n: number, noun = "song"): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

/** One list video as the song it is saved as. */
function songBodyOf(item: YoutubeListItem) {
  const song = songOfVideo(item);
  return {
    url: youtubeWatchUrl(item.videoId),
    title: song.title,
    originalTitle: item.title,
    ...(song.artist === null ? {} : { artist: song.artist }),
  };
}
