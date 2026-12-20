import { artistKey } from "./artist-key";

// A YouTube video's own words (its title, the channel that posted it) read
// as a song: "Daft Punk - Around the World (Official Video)" posted by
// "Daft Punk" is the song "Around the World" by "Daft Punk". A guess the
// person sees and corrects before saving — never applied on its own.

export interface VideoSong {
  /** The song's title, the video's noise taken off. Never empty. */
  title: string;
  /** Who it is by; null when neither the title nor the channel says. */
  artist: string | null;
}

/** What a bracketed note says when it is about the VIDEO, not the song. */
const NOISE =
  /\b(official|video|videoclip|audio|lyrics?|visuali[sz]er|hd|hq|4k|mv|m\/v|remaster(ed)?|explicit|clip officiel|full album|out now)\b/i;

/** What a bracketed note says when it names a VERSION of the song: kept. */
const VERSION =
  /\b(feat|ft|featuring|with|live|remix|version|edit|mix|acoustic|cover|demo|instrumental|unplugged|session|from)\b/i;

const BRACKETED = /\s*[([]([^()[\]]*)[)\]]/g;

/** "Artist - Title": a dash with a space either side. */
const DASH = /\s+[-–—]\s+/;

/** `Artist "Title"`: the whole rest of the title in quotes. */
const QUOTED = /^(.+?)\s+["“«]\s*(.+?)\s*["”»]$/;

function tidy(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–—|:]+|[\s\-–—|:]+$/g, "")
    .trim();
}

/** The title without the notes about the video ("(Official Video)", "[HD]"). */
function withoutNoise(title: string): string {
  const stripped = title.replace(BRACKETED, (whole, note: string) =>
    NOISE.test(note) && !VERSION.test(note) ? "" : whole,
  );
  // A trailing unbracketed note: "Song | Official Video", "Song - Official Audio".
  const parts = stripped.split(/\s+[|\-–—]\s+/);
  const last = parts.at(-1);
  if (
    parts.length > 1 &&
    last !== undefined &&
    NOISE.test(last) &&
    !VERSION.test(last) &&
    last.trim().split(/\s+/).length <= 4
  ) {
    return tidy(stripped.slice(0, stripped.lastIndexOf(last)));
  }
  return tidy(stripped);
}

/** The channel's name as an artist's: no " - Topic", "VEVO" or "Official". */
function artistOfChannel(channel: string): string | null {
  const name = tidy(
    channel
      .replace(/\s+-\s+Topic$/i, "")
      .replace(/\s*VEVO$/i, "")
      .replace(/\s+Official(\s+Channel)?$/i, "")
      .replace(/^Official\s+/i, ""),
  );
  return artistKey(name) === "" ? null : name;
}

/**
 * The song a YouTube video is, from its title and channel. "Artist - Title"
 * (or `Artist "Title"`) names both — the other way round when the channel
 * is the right-hand side's ("Title - Artist"); a title with neither is the
 * song's, by the channel. Notes about the video are taken off; notes about
 * the version ("(feat. …)", "(Live at …)", "(… Remix)") stay.
 */
export function songOfVideo(video: {
  title: string;
  channel: string;
}): VideoSong {
  const clean = withoutNoise(video.title);
  const channelArtist = artistOfChannel(video.channel);
  const dash = DASH.exec(clean);
  if (dash !== null) {
    const left = tidy(clean.slice(0, dash.index));
    const right = tidy(clean.slice(dash.index + dash[0].length));
    if (left !== "" && right !== "") {
      const swapped =
        channelArtist !== null &&
        artistKey(right) === artistKey(channelArtist) &&
        artistKey(left) !== artistKey(channelArtist);
      return swapped
        ? { title: left, artist: right }
        : { title: right, artist: left };
    }
  }
  const quoted = QUOTED.exec(clean);
  if (quoted !== null) {
    return { title: tidy(quoted[2] ?? ""), artist: tidy(quoted[1] ?? "") };
  }
  // Nothing left once the noise is off ("(Official Video)" alone): the raw title.
  return {
    title: clean === "" ? video.title.trim() : clean,
    artist: channelArtist,
  };
}
