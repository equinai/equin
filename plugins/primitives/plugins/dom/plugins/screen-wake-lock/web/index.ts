import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";

export {
  holdScreenAwake,
  useScreenWakeLock,
} from "./internal/screen-wake-lock";

export default {
  description:
    "Keep the screen — and so the computer — from sleeping while something the user is watching or listening to runs (playback): useScreenWakeLock(active) holds the Screen Wake Lock (navigator.wakeLock 'screen') while `active` and the page is visible, takes it again each time the page is shown (the browser drops it on hide), and releases it when `active` goes false or the component unmounts; holdScreenAwake() is the same outside React, answering its release. Where the browser has no wake lock (an insecure context, an older browser) it holds nothing; a request the browser refuses (NotAllowedError: battery saver, a permissions policy) is a refusal, not an error.",
  contributions: [],
} satisfies PluginDefinition;
