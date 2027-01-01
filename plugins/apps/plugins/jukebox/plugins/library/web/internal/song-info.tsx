import { useState, type ReactNode } from "react";
import {
  Button,
  ControlSizeProvider,
  cn,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { InlinePopover } from "@plugins/primitives/plugins/overlay/plugins/popover/web";
import { IconButton } from "@plugins/primitives/plugins/icon-button/web";
import { Part } from "@plugins/primitives/plugins/css/plugins/surface-parts/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Line } from "@plugins/primitives/plugins/css/plugins/line/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { Clip } from "@plugins/primitives/plugins/css/plugins/clip/web";
import { Center } from "@plugins/primitives/plugins/css/plugins/center/web";
import { Cluster } from "@plugins/primitives/plugins/css/plugins/cluster/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { rigidClass } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import { StatusDot } from "@plugins/primitives/plugins/css/plugins/status-dot/web";
import { CopyButton } from "@plugins/primitives/plugins/copy-to-clipboard/web";
import { activationProps } from "@plugins/primitives/plugins/link-gesture/web";
import { newTabAnchorProps } from "@plugins/primitives/plugins/link-gesture/plugins/new-tab/web";
import type { ItemActionProps } from "@plugins/primitives/plugins/data-view/web";
import { useLive } from "@plugins/network/plugins/live/web";
import { matchResource } from "@plugins/network/plugins/live/plugins/live-state/web";
import { useDateFormatter } from "@plugins/fields/plugins/date/plugins/format/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import {
  youtubeThumbnailUrl,
  youtubeWatchUrl,
} from "@plugins/integrations/plugins/youtube/core";
import {
  isDeadVideo,
  jukeboxVideoFacts,
  songLengthClock,
  type JukeboxSong,
  type VideoFacts,
} from "@plugins/apps/plugins/jukebox/plugins/library-core/core";
import { useJukeboxTags } from "@plugins/apps/plugins/jukebox/plugins/library-core/web";
import { useLibraryLinks } from "./panes";
import { SongInfo as SongInfoSlots } from "./song-info-slots";
import {
  agoInWords,
  bareLink,
  oembedWords,
  playerWords,
  plural,
} from "./song-info-words";

const infoIcon = symbol("info");
const replacedIcon = symbol("refresh");

/**
 * Info — the last of a song row's actions: a card hung off it with what is
 * known about the song (proto-1792801597-cohp0r, scenes `#info` and
 * `#info-removed`). Closes on an outside click and on Escape (the popover's
 * own). Its body mounts only once opened, so the video's facts are read only
 * while someone looks.
 */
export function SongInfoAction({
  row,
}: ItemActionProps<JukeboxSong>): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <InlinePopover
      open={open}
      onOpenChange={setOpen}
      layout="flow"
      width="card-wide"
      // Its body reads the video's facts live: that read stops once closed.
      resetOnClose
      align="end"
      trigger={
        <IconButton
          icon={infoIcon}
          label="Info"
          pressed={open}
          onClick={(e) => e.stopPropagation()}
        />
      }
    >
      <SongInfo song={row} onLeave={() => setOpen(false)} />
    </InlinePopover>
  );
}

/** The card: who and what, then each fact on a labelled line. */
function SongInfo({
  song,
  onLeave,
}: {
  song: JukeboxSong;
  /** Called when the card sends the user elsewhere (a tag). */
  onLeave: () => void;
}): ReactNode {
  const dead = song.youtubeId !== null && isDeadVideo(song.videoStatus);
  const link =
    song.youtubeId === null ? song.url : youtubeWatchUrl(song.youtubeId);
  return (
    // The card is not part of the row: a click or a double-click in it must
    // not play or select the song underneath.
    <Stack
      gap="md"
      aria-label={`About ${song.title}`}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <Head song={song} removed={song.videoStatus === "gone"} />
      {dead && song.youtubeId !== null ? (
        <DeadNotice
          song={song}
          videoId={song.youtubeId}
          removed={song.videoStatus === "gone"}
        />
      ) : null}
      {!dead && song.videoReplacedAt !== null ? (
        <Replaced at={new Date(song.videoReplacedAt)} />
      ) : null}
      <Stack gap="smd">
        {song.originalTitle === null ? null : (
          <Fact label="Bookmark">
            <Text variant="group">{song.originalTitle}</Text>
          </Fact>
        )}
        <Fact label="Link">
          <Line className="gap-xs">
            <Fill>
              <a {...newTabAnchorProps(link)} className="block">
                <Text variant="group">{bareLink(link)}</Text>
              </a>
            </Fill>
            <CopyButton
              text={link}
              tooltip="Copy link"
              aspect="inline"
              className="text-faint-foreground"
              iconClassName={cn("size-3")}
            />
          </Line>
          {song.replacedUrl === null ? null : (
            <Text variant="caption" tone="faint">
              Was <s>{bareLink(song.replacedUrl)}</s>
            </Text>
          )}
        </Fact>
        <Saved song={song} />
        {song.youtubeId === null ? null : <Length song={song} />}
        <Tags song={song} onLeave={onLeave} />
        <Listens song={song} />
        {song.youtubeId === null ? (
          <Fact label="Plays on">
            <Text variant="group">{capitalised(song.source)}</Text>
            <Text variant="caption" tone="faint">
              Opens in a new tab
            </Text>
          </Fact>
        ) : (
          <YouTubeFact song={song} videoId={song.youtubeId} dead={dead} />
        )}
      </Stack>
    </Stack>
  );
}

/**
 * The song's still (a removed video has none; one closed to other sites
 * still has its own), its title and its artist.
 */
function Head({ song, removed }: { song: JukeboxSong; removed: boolean }) {
  return (
    <Stack direction="row" gap="md" align="center">
      <Clip className={`${rigidClass()} w-24 aspect-video rounded-md bg-muted`}>
        {song.youtubeId !== null && !removed ? (
          <img
            src={youtubeThumbnailUrl(song.youtubeId, "mq")}
            alt=""
            className="size-full object-cover"
          />
        ) : (
          <Center axis="both" className="size-full">
            <Text variant="caption" tone="faint">
              {removed ? "removed" : song.source}
            </Text>
          </Center>
        )}
      </Clip>
      <Fill>
        <Stack gap="2xs">
          <Text variant="label" strong>
            {song.title}
          </Text>
          <Text variant="caption" tone="faint">
            {song.artist ?? "Unknown artist"}
          </Text>
        </Stack>
      </Fill>
    </Stack>
  );
}

/**
 * A dead video — removed from YouTube, or closed to other sites: when a
 * source last found it so, and what the `SongInfo.DeadActions` contributors
 * offer (find-video's Find a new video).
 */
function DeadNotice({
  song,
  videoId,
  removed,
}: {
  song: JukeboxSong;
  videoId: string;
  removed: boolean;
}) {
  const facts = useLive(jukeboxVideoFacts, { videoId });
  const format = useDateFormatter();
  return (
    <Part.Card
      wash="failed"
      title={removed ? "Removed from YouTube" : "Can't play outside YouTube"}
      actions={
        <SongInfoSlots.DeadActions.Render>
          {(item) => <item.component song={song} />}
        </SongInfoSlots.DeadActions.Render>
      }
      meta={matchResource(facts, {
        ready: (f) => {
          const checked = lastFoundDead(f);
          return checked === null ? null : (
            <Text variant="caption" tone="faint">
              Can't play · checked {format.date(checked, { year: "always" })}
            </Text>
          );
        },
      })}
    />
  );
}

/**
 * The song was given a new video (find-video): when. The old link is kept on
 * the song, shown as "Was …" under the new one.
 */
function Replaced({ at }: { at: Date }) {
  return (
    <Part.Card
      wash="accent"
      icon={<Icon icon={replacedIcon} />}
      title={`Video replaced ${agoInWords(at, new Date())}`}
      hint="the old one was removed"
    />
  );
}

/**
 * When a source last found the video dead. The ledger keeps each source's
 * LAST answer only (a refusal re-asks oEmbed), so this is when it was last
 * confirmed, not when it died.
 */
function lastFoundDead(facts: VideoFacts): Date | null {
  if (facts.kind === "unknown") return null;
  const dates = [facts.player, facts.oembed].flatMap((e) =>
    e !== null && isDeadVideo(e.status) ? [new Date(e.at).getTime()] : [],
  );
  return dates.length === 0 ? null : new Date(Math.max(...dates));
}

function Saved({ song }: { song: JukeboxSong }) {
  const format = useDateFormatter();
  const at = new Date(song.addedAt);
  return (
    <Fact label="Saved">
      <Text variant="group">{format.date(at, { year: "always" })}</Text>
      <Text variant="caption" tone="faint">
        {agoInWords(at, new Date())}
        {song.inbox ? " · in your inbox" : ""}
      </Text>
    </Fact>
  );
}

/**
 * How long its video is — read from YouTube without playing it, and kept
 * once the video is removed. "Not read yet" until the length job reached it;
 * "Unknown" when YouTube has none to give (the video was removed before its
 * length was read, is private or blocked).
 */
function Length({ song }: { song: JukeboxSong }) {
  return (
    <Fact label="Length">
      <Text variant="group" className="tabular-nums">
        {song.length !== null
          ? songLengthClock(song.length)
          : song.lengthState === "pending"
            ? "Not read yet"
            : "Unknown"}
      </Text>
    </Fact>
  );
}

/** Its tags, each opening its view (and closing the card). */
function Tags({ song, onLeave }: { song: JukeboxSong; onLeave: () => void }) {
  const tags = useJukeboxTags();
  const { tagLink } = useLibraryLinks();
  if (song.tags.length === 0) return null;
  return (
    <Fact label="Tags">
      {matchResource(tags, {
        ready: (all) => {
          const byId = new Map(all.map((t) => [t.id as string, t.name]));
          return (
            <ControlSizeProvider size="sm">
              <Cluster gap="xs">
                {song.tags.map((id) => (
                  <Button
                    key={id}
                    variant="outline"
                    shape="pill"
                    onClickCapture={onLeave}
                    {...activationProps(tagLink(id))}
                  >
                    {tagName(byId, id)}
                  </Button>
                ))}
              </Cluster>
            </ControlSizeProvider>
          );
        },
      })}
    </Fact>
  );
}

function Listens({ song }: { song: JukeboxSong }) {
  const plays = song.playCount ?? 0;
  const skips = song.skipCount ?? 0;
  return (
    <Fact label="Listens">
      {plays + skips === 0 ? (
        <Text variant="group" tone="faint">
          Never played
        </Text>
      ) : (
        <>
          <Text variant="group" className="tabular-nums">
            {plural(plays, "play")} · {plural(skips, "skip")}
          </Text>
          {song.lastPlayedAt === null ? null : (
            <Text variant="caption" tone="faint">
              Last {agoInWords(new Date(song.lastPlayedAt), new Date())}
            </Text>
          )}
        </>
      )}
    </Fact>
  );
}

/**
 * Whether its video plays, what YouTube calls it, and the evidence: the
 * player's refusal (or the song's last play, when it never refused) and
 * oEmbed's answer, each dated.
 */
function YouTubeFact({
  song,
  videoId,
  dead,
}: {
  song: JukeboxSong;
  videoId: string;
  dead: boolean;
}) {
  const facts = useLive(jukeboxVideoFacts, { videoId });
  const format = useDateFormatter();
  const day = (at: string | Date) =>
    format.date(new Date(at), { year: "always" });
  // "Plays" only on evidence: a verdict of ok, or a play heard here.
  const verdict = dead
    ? { tone: "failed" as const, words: "Unavailable" }
    : song.videoStatus === "ok" || song.lastPlayedAt !== null
      ? { tone: "success" as const, words: "Plays" }
      : { tone: "neutral" as const, words: "Not checked yet" };
  return (
    <Fact label="YouTube">
      <Line className="gap-xsm">
        <StatusDot tone={verdict.tone} />
        <Text variant="group">{verdict.words}</Text>
      </Line>
      {matchResource(facts, {
        ready: (f) => {
          const player =
            f.kind === "known" && f.player !== null
              ? `error ${f.player.code} · ${playerWords(f.player.status)} · ${day(f.player.at)}`
              : song.lastPlayedAt !== null
                ? `played · ${day(song.lastPlayedAt)}`
                : null;
          const oembed =
            f.kind === "known" && f.oembed !== null
              ? `${f.oembed.code} · ${oembedWords(f.oembed.status)} · ${day(f.oembed.at)}`
              : null;
          const name =
            !dead && f.kind === "known" && f.title !== null
              ? `“${f.title}”${f.channel === null ? "" : ` · ${f.channel}`}`
              : null;
          return (
            <>
              {name === null ? null : (
                <Text variant="caption" tone="faint">
                  {name}
                </Text>
              )}
              {player === null ? null : (
                <Evidence source="Player">{player}</Evidence>
              )}
              {oembed === null ? null : (
                <Evidence source="oEmbed">{oembed}</Evidence>
              )}
            </>
          );
        },
      })}
    </Fact>
  );
}

/** One source's dated answer, under the YouTube fact. */
function Evidence({ source, children }: { source: string; children: string }) {
  return (
    <Line className="gap-smd">
      <Text variant="caption" tone="faint" className={`${rigidClass()} w-12`}>
        {source}
      </Text>
      <Text variant="caption" tone="faint" className="tabular-nums">
        {children}
      </Text>
    </Line>
  );
}

/** One labelled fact: the label in its column, the value's lines beside it. */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Stack direction="row" gap="md" align="start">
      <Text variant="caption" tone="faint" className={`${rigidClass()} w-20`}>
        {label}
      </Text>
      <Fill>
        <Stack gap="2xs">{children}</Stack>
      </Fill>
    </Stack>
  );
}

/** A song's tag by name: the tag set holds every tag a song carries. */
function tagName(byId: ReadonlyMap<string, string>, id: string): string {
  const name = byId.get(id);
  if (name === undefined) {
    throw new Error(`SongInfo: tag ${id} is not in the tag tree`);
  }
  return name;
}

function capitalised(word: string): string {
  return word.length === 0 ? word : word[0]!.toUpperCase() + word.slice(1);
}
