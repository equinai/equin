import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { ExternalHosts } from "@plugins/framework/plugins/browser-server/web";
import { youtubeEmbedService } from "../core";

export {
  loadYouTubeIframeApi,
  YouTubeIframeApiLoadError,
  type YTNamespace,
  type YTPlayer,
} from "./internal/iframe-api";
export {
  YouTubePlayerNotReadyError,
  type YouTubeAudio,
  type YouTubePlaybackState,
  type YouTubePlayerCallbacks,
  type YouTubePlayerController,
  type YouTubePlayerState,
  type YouTubePlaylist,
  type YouTubePlaylistPosition,
  type YouTubeRange,
} from "./internal/controller";
export {
  useYouTubePlayer,
  useYouTubePlayerState,
  useYouTubePlayhead,
} from "./internal/hooks";
export {
  YouTubePlayer,
  type YouTubePlayerMedia,
  type YouTubePlayerProps,
} from "./components/youtube-player";
export { createMediaClock, type MediaClock } from "./internal/media-clock";

export default {
  description:
    "Embedded YouTube player the app controls: loadYouTubeIframeApi (the IFrame API, loaded once), <YouTubePlayer controller videoId loop | playlist autoplay audio onReady onPlaying onError onStateChange/> (one video on an optional loop, or a playlist — a video's Mix via youtubeMixList — whose entry playing the state follows: videoId, title, channel, playlist ids and index) bound to a useYouTubePlayer() controller (without controls the iframe takes no pointer and its thumbnail covers it until it first plays, so none of YouTube's chrome shows, and a click opens the video on youtube.com at the playhead) (play, pause, isPlaying, isAdvancing, playRange for one pass then back to the loop, seek — re-cueing a video that has not started rather than starting it — getCurrentTime, getDuration, getPlaybackRate, setPlaybackRate resolving to the rate the video took, next / previous / playAt in a playlist), useYouTubePlayerState, useYouTubePlayhead (one read per animation frame while playing), and createMediaClock (a smoothed, slewed reading of the playhead for something slaved to it). Loops without polling: one timer to the loop's end, reset on every state change.",
  contributions: [
    ExternalHosts.Declare({
      service: youtubeEmbedService,
      reason: "YouTube's embedded player and its videos' thumbnails.",
    }),
  ],
} satisfies PluginDefinition;
