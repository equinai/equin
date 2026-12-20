import { youtubeVideoId } from "@plugins/integrations/plugins/youtube/core";
import { canParseUrl } from "@plugins/packages/plugins/floor-compat/core";

const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
]);

/** The YouTube video a tab shows; null on any other page. */
export function videoOfTab(tabUrl: string): string | null {
  if (!canParseUrl(tabUrl)) return null;
  if (!YOUTUBE_HOSTS.has(new URL(tabUrl).hostname)) return null;
  return youtubeVideoId(tabUrl);
}

/**
 * What the tab itself calls the video, for one YouTube would not name (its
 * oEmbed answered nothing): the tab's title without the unread count YouTube
 * leads it with and the " - YouTube" it ends with.
 */
export function videoTitleOfTab(tabTitle: string): string {
  return tabTitle
    .replace(/^\(\d+\+?\)\s*/, "")
    .replace(/\s+-\s+YouTube( Music)?$/, "")
    .trim();
}
