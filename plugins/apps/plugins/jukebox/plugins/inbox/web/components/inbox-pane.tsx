import { useMemo, useState, type ComponentProps, type ReactNode } from "react";
import {
  Pane,
  PaneChrome,
  defineRoute,
  useOpenPane,
} from "@plugins/primitives/plugins/pane/web";
import {
  DataView,
  defineDataView,
  defineItemActions,
  fieldOverrides,
  liveDataSource,
  type ItemActionProps,
} from "@plugins/primitives/plugins/data-view/web";
import { useLive } from "@plugins/network/plugins/live/web";
import {
  foldResource,
  useCombinedResources,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import {
  Button,
  ControlSizeProvider,
  Input,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Cluster } from "@plugins/primitives/plugins/css/plugins/cluster/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { IconButton } from "@plugins/primitives/plugins/icon-button/web";
import { Theme } from "@plugins/primitives/plugins/css/plugins/theme-boundary/web";
import { subThemeScope } from "@plugins/primitives/plugins/css/plugins/ui-kit/core";
import { useDateFormatter } from "@plugins/fields/plugins/date/plugins/format/web";
import { useToast } from "@plugins/shell/plugins/notifications/web";
import { TagPickerPopover } from "@plugins/tag-tree/plugins/picker/web";
import { transient } from "@plugins/primitives/plugins/kept-state/core";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import { jukeboxApp } from "@plugins/apps/plugins/jukebox/plugins/shell/core";
import {
  jukeboxInboxSuggestions,
  jukeboxSongs,
  jukeboxTagIdKind,
  jukeboxTagTree,
  type InboxSuggestions,
  type JukeboxArtist,
  type JukeboxSong,
} from "@plugins/apps/plugins/jukebox/plugins/library-core/core";
import {
  useAddSong,
  useFileSuggestedInbox,
  useJukeboxArtists,
  useUpdateSong,
} from "@plugins/apps/plugins/jukebox/plugins/library-core/web";
import {
  pageToolbar,
  songCover,
  usePlayScope,
} from "@plugins/apps/plugins/jukebox/plugins/library/web";
import { playableOf } from "@plugins/apps/plugins/jukebox/plugins/player/core";
import { useJukeboxPlayer } from "@plugins/apps/plugins/jukebox/plugins/player/web";

import { jukeboxInboxTheme } from "../internal/inbox-theme";

/** The inbox's songs: its own surface (newest first, no grouping). */
export const INBOX_VIEW = defineDataView("jukebox.inbox");

const inboxSource = liveDataSource(jukeboxSongs, {
  surface: INBOX_VIEW,
  unscoped: {
    reason:
      "the inbox lists songs by their own fields: title, artist, tags and the date saved",
  },
  // No search box of its own: the app's one search is the top strip's
  // (library's JukeboxShell.Search), and a second one bound "/" too.
  searchable: [],
}).scoped({ where: { inbox: true } });

/** The title over its artist and the day it was saved. */
const PLACE = { artist: "line2", addedAt: "line2" } as const;
const VIEW_OPTIONS = { list: { stackedTrailing: "slots" } } as const;
const inboxOverrides = fieldOverrides(jukeboxSongs, {
  addedAt: { cell: (song) => <SavedOn at={song.addedAt} /> },
});

const playIcon = symbol("play-arrow");
const equalizerIcon = symbol("graphic-eq");
const fileIcon = symbol("person");
const tagIcon = symbol("sell");
const addIcon = symbol("add-link");

/** The inbox rows' actions: Play, file under the suggested artist, file under a tag. */
export const InboxActions = defineItemActions<JukeboxSong>();

/** The songs not filed yet. */
export const inboxPane = Pane.define({
  title: "Inbox",
  route: defineRoute({ id: "jukebox-inbox", segment: "inbox" }),
  app: jukeboxApp,
  component: InboxBody,
});

function InboxBody(): ReactNode {
  return (
    <PaneChrome pane={inboxPane} layout="page">
      <Theme name={subThemeScope(jukeboxInboxTheme)} surface="none">
        <InboxHeader />
        <DataView<JukeboxSong>
          source={inboxSource}
          overrides={inboxOverrides}
          place={PLACE}
          viewOptions={VIEW_OPTIONS}
          views={["list"]}
          defaultView="list"
          toolbar={pageToolbar}
          switcherForm="none"
          actions={<InboxToolbarActions />}
          cover={songCover}
          itemActions={InboxActions}
          selectedRowId={useJukeboxPlayer().nowPlayingSongId ?? undefined}
          emptyState={<>Inbox zero — every song is filed.</>}
        />
      </Theme>
    </PaneChrome>
  );
}

/** The heading, what the inbox holds, and the add-a-link box beside them —
 *  under them where the two do not fit. */
function InboxHeader(): ReactNode {
  const count = useLive(jukeboxSongs, { count: true, where: { inbox: true } });
  return (
    <Cluster gap="xl" align="end">
      <Fill className="min-w-60">
        <Stack gap="xs">
          <Text as="h1" variant="headline">
            Inbox
          </Text>
          <Text variant="body" tone="muted">
            {foldResource(count, {
              loading: () => "…",
              error: () => "The inbox could not be counted",
              ready: (n) =>
                n === 0
                  ? "Nothing to file."
                  : `${n.toLocaleString()} song${n === 1 ? "" : "s"} saved and not filed yet, newest first.`,
            })}
          </Text>
        </Stack>
      </Fill>
      <Fill className="min-w-80">
        <AddSongForm />
      </Fill>
    </Cluster>
  );
}

/** Over the whole inbox, at the toolbar's end: Listen through and File all. */
function InboxToolbarActions(): ReactNode {
  const count = useLive(jukeboxSongs, { count: true, where: { inbox: true } });
  const suggestions = useLive(jukeboxInboxSuggestions);
  const fileAll = useFileSuggestedInbox();
  const play = usePlayScope();
  const inboxLink = useOpenPane().to(inboxPane, {}, { mode: "root" });
  const toast = useToast();
  const suggested = foldResource(suggestions, {
    loading: () => null,
    error: () => null,
    ready: (s) => s.suggestions.length,
  });
  return (
    <ControlSizeProvider size="xs">
      <Cluster gap="sm">
        <Button
          variant="outline"
          disabled={foldResource(count, {
            loading: () => true,
            error: () => true,
            ready: (n) => n === 0,
          })}
          onClick={() =>
            play({
              query: { scope: { kind: "inbox" } },
              name: "Inbox",
              link: inboxLink,
            })
          }
        >
          <Icon icon={playIcon} />
          Listen through
        </Button>
        <Button
          disabled={suggested === null || suggested === 0}
          onClick={async () => {
            const { filed } = await fileAll.mutateAsync({});
            toast({
              type: "jukebox-inbox-filed",
              title: `Filed ${filed.toLocaleString()} song${filed === 1 ? "" : "s"} under their artists`,
              description: "",
              category: "confirmations",
            });
          }}
        >
          {suggested === null
            ? "File all known artists"
            : `File all ${suggested.toLocaleString()} known artists`}
        </Button>
      </Cluster>
    </ControlSizeProvider>
  );
}

/** A song's date saved, in words: "saved Jul 8, 2026". */
function SavedOn({ at }: { at: Date }): ReactNode {
  const format = useDateFormatter();
  return <>saved {format.date(at, { year: "always" })}</>;
}

/**
 * Add a song by pasting its link: it lands at the top of the inbox, titled
 * from the link (a YouTube video's own title) unless it is already a song.
 */
function AddSongForm(): ReactNode {
  const [url, setUrl] = useState("");
  const addSong = useAddSong();
  const toast = useToast();
  const submit = async () => {
    const link = url.trim();
    if (link === "") return;
    const result = await addSong.mutateAsync({ body: { url: link } });
    setUrl("");
    toast({
      type: "jukebox-song-added",
      title:
        result.kind === "added"
          ? `Added to the inbox · ${result.song.title}`
          : `Already in your library · ${result.song.title}`,
      description: "",
      category: "confirmations",
    });
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Stack direction="row" gap="sm" align="center">
        <Fill>
          <Input
            keep={transient(
              "a link pasted to add: added at once, then cleared",
            )}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="Paste a link to add a song (YouTube, SoundCloud, Bandcamp…)"
            aria-label="Song link"
          />
        </Fill>
        <Button type="button" disabled={url.trim() === ""} onClick={submit}>
          <Icon icon={addIcon} />
          Add song
        </Button>
      </Stack>
    </form>
  );
}

/** Play: the inbox from this song on (newest first); a song elsewhere opens its link. */
export function PlayInboxAction({
  row,
}: ItemActionProps<JukeboxSong>): ReactNode {
  const play = usePlayScope();
  const inboxLink = useOpenPane().to(inboxPane, {}, { mode: "root" });
  const playing = useInboxSongPlaying(row);
  const playable = playableOf(row);
  if (playable.kind === "dead") return null;
  return (
    <IconButton
      icon={playing ? equalizerIcon : playIcon}
      label={playable.kind === "not-youtube" ? `Open on ${row.source}` : "Play"}
      onClick={(e) => {
        e.stopPropagation();
        if (playable.kind === "not-youtube") {
          window.open(playable.url, "_blank", "noopener");
          return;
        }
        return play({
          query: { scope: { kind: "inbox" } },
          name: "Inbox",
          link: inboxLink,
          startSongId: row.id,
        });
      }}
    />
  );
}

export function useInboxSongPlaying(song: JukeboxSong): boolean {
  return useJukeboxPlayer().nowPlayingSongId === song.id;
}

/** Each inbox song's suggested artist, by song id; empty until read. */
function useSuggestedArtists(): ReadonlyMap<string, ArtistSuggestion> {
  const suggestions = useLive(jukeboxInboxSuggestions);
  const artists = useJukeboxArtists();
  const both = useCombinedResources({ suggestions, artists });
  return useMemo(
    () =>
      foldResource(both, {
        // No suggestion is offered until both are read: a row files by hand.
        loading: (): ReadonlyMap<string, ArtistSuggestion> => new Map(),
        error: (): ReadonlyMap<string, ArtistSuggestion> => new Map(),
        ready: (data) => suggestionsById(data),
      }),
    [both],
  );
}

type ArtistSuggestion = { artist: JukeboxArtist; why: "artist" | "title" };

/** The suggestions keyed by song, each naming its artist row. */
function suggestionsById({
  suggestions,
  artists,
}: {
  suggestions: InboxSuggestions;
  artists: readonly JukeboxArtist[];
}): ReadonlyMap<string, ArtistSuggestion> {
  const byId = new Map(artists.map((a) => [a.id as string, a]));
  return new Map(
    suggestions.suggestions.flatMap((s) => {
      const artist = byId.get(s.artistId);
      return artist === undefined
        ? []
        : [[s.songId as string, { artist, why: s.why }] as const];
    }),
  );
}

/** File the song under its suggested artist — shown only when it has one. */
export function FileUnderArtistAction({
  row,
}: ItemActionProps<JukeboxSong>): ReactNode {
  const suggestion = useSuggestedArtists().get(row.id);
  const update = useUpdateSong();
  if (suggestion === undefined) return null;
  const { artist, why } = suggestion;
  return (
    <ControlSizeProvider size="xs">
      <Button
        variant="dashed"
        aria-label={
          why === "artist"
            ? `File under ${artist.name}, the artist it was saved with`
            : `File under ${artist.name}, named in its title`
        }
        onClick={(e) => {
          e.stopPropagation();
          return update.mutateAsync({
            params: { id: row.id },
            body: { artist: artist.name, inbox: false },
          });
        }}
      >
        <Icon icon={fileIcon} />
        {artist.name}
      </Button>
    </ControlSizeProvider>
  );
}

/** File the song under a tag (it leads its tags, giving its genre). */
export function FileUnderTagAction({
  row,
}: ItemActionProps<JukeboxSong>): ReactNode {
  const update = useUpdateSong();
  const hasSuggestion = useSuggestedArtists().has(row.id);
  return (
    <TagPickerPopover
      tree={jukeboxTagTree}
      selected={[]}
      onPick={(tagId) => {
        if (tagId === null) return;
        void update.mutateAsync({
          params: { id: row.id },
          body: {
            tags: [
              jukeboxTagIdKind.key(tagId),
              ...row.tags
                .filter((t) => t !== tagId)
                .map((t) => jukeboxTagIdKind.key(t)),
            ],
            inbox: false,
          },
        });
      }}
      trigger={
        <FileUnderTagButton onClick={(e) => e.stopPropagation()}>
          <Icon icon={tagIcon} />
          {hasSuggestion ? "Tag instead…" : "Add a tag…"}
        </FileUnderTagButton>
      }
    />
  );
}

/**
 * The picker's trigger. A component that spreads what it is handed onto the
 * `Button`: the popover merges its trigger props into the element it is given,
 * and the density provider around the button renders no DOM node to take them.
 */
function FileUnderTagButton(props: ComponentProps<typeof Button>): ReactNode {
  return (
    <ControlSizeProvider size="xs">
      <Button {...props} variant="outline" />
    </ControlSizeProvider>
  );
}
