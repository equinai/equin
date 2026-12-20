import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { BrowserExtension } from "@plugins/companions/plugins/browser-extension/web";
import { JukeboxSection } from "./components/jukebox-section";

export default {
  description:
    "The browser extension's Jukebox section (BrowserExtension.Section 'jukebox'), shown on a YouTube video: the song the tab plays, offered for the Jukebox — its title and artist read from the video's own title and channel (editable), tags suggested from the artist's other songs plus the tag picker, and one button saying where it goes (the Inbox, or the tags picked). A video already in the library shows as saved — when, its tags (edited in place), Open in Jukebox, and Undo right after a save or Remove.",
  contributions: [
    BrowserExtension.Section({
      id: "jukebox",
      label: "Jukebox",
      component: JukeboxSection,
    }),
  ],
} satisfies PluginDefinition;
