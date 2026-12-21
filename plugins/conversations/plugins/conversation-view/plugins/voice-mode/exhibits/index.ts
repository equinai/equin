import { appExhibit } from "@plugins/plugin-meta/plugins/exhibits/core";
import { longLineExhibits } from "./internal/long-line";

// An app exhibit: voice mode over a SCRIPTED reply (no conversation, no
// agent) — the speech host is this machine's, opened by the Turn on press.
// The e2e `voice-mode/e2e/scripted-reply.ts` drives it with the host stubbed.
export default [
  appExhibit({
    id: "voice-mode/scripted",
    label: "Voice mode (scripted reply)",
    widths: [720],
    load: () => import("./internal/scripted"),
  }),
  // The ear alone (no voice, no agent): `e2e/turn-end-wav.ts` measures where
  // a recorded WAV's turns end.
  appExhibit({
    id: "voice-mode/ear",
    label: "Voice mode (the ear alone)",
    widths: [720],
    load: () => import("./internal/ear"),
  }),
  // Read aloud on demand (voice mode off), and a click moving the voice:
  // `e2e/read-aloud.ts` measures it on the real speech host.
  appExhibit({
    id: "voice-mode/read-aloud",
    label: "Voice mode (read a message aloud)",
    widths: [720],
    load: () => import("./internal/read-aloud"),
  }),
  // Leaving a conversation while its reply is said: `e2e/switch-away.ts`.
  appExhibit({
    id: "voice-mode/switch",
    label: "Voice mode (switching conversation)",
    widths: [720],
    load: () => import("./internal/switch"),
  }),
  ...longLineExhibits,
];
