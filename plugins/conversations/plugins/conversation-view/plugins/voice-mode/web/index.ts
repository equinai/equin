import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { Core } from "@plugins/framework/plugins/web-sdk/core";
import { ConfigV2 } from "@plugins/config_v2/web";
import { Reports } from "@plugins/reports/web";
import { Conversation } from "@plugins/conversations/plugins/conversation-view/web";
import { PromptEditorSlots } from "@plugins/primitives/plugins/prompt-editor/web";
import {
  InlineChip,
  inlineChip,
} from "@plugins/primitives/plugins/text-editor/plugins/inline-chip/web";
import { VOICE_MODE_RE, voiceModeConfig } from "../core";
import { JsonlRowActions } from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/plugins/row-actions/web";
import { ReadAloudAction } from "./components/read-aloud-action";
import { SpokenChip } from "./components/spoken-chip";
import { VoiceModeFailedKindView } from "./components/voice-mode-failed-kind-view";
import { VoiceModeEntry } from "./components/voice-mode-entry";
import { VoiceModeTakeover } from "./components/voice-mode-takeover";
import { VoiceStartHost } from "./components/voice-start-host";
import { VoiceModeSessions } from "./components/voice-mode-session";
import { VoiceAwayButton } from "./components/voice-away-button";
import { ActionBar } from "@plugins/shell/plugins/action-bar/web";
import { VOICE_TAKEOVER } from "./internal/voice-mode-store";

export {
  VoiceStartButton,
  VoiceStartSurface,
  useVoiceStarting,
} from "./components/voice-start";
export type {
  VoiceStartLaunch,
  VoiceStartLaunched,
  VoiceStartTurn,
} from "./internal/voice-start-store";

export default {
  description:
    "Voice mode on a conversation: talk with the agent and hear it. A wave button beside the dictation mic turns it on (per conversation, page state only — first use downloads dictation and the voice), and the prompt box becomes the voice surface (the keyboard gives the prompt back while voice mode keeps going). The microphone stays open: what the user says shows live and is sent as their turn once they pause and an on-device turn model (Smart Turn v3.2) judges from the audio that they sound finished — the engine's draft settled first so the ending is intact; a turn that sounds unfinished (the model's verdict, or an ending on a filler: 'uh', 'and so', 'euh') keeps the floor ('Go on', still listening) and is sent as it is after 3 s of silence — carrying a <voice-mode> token (the Voice mode instructions from Settings → Config, filled with the voice's language and gender), drawn as a Spoken chip and dropped when Stop hands the turn back to the draft. The microphone stays open while the voice speaks: words said over it stop the voice at once and become the user's turn (sent at once while the agent writes, after its running tool otherwise), carrying how far the reply was heard, marked 'heard to here' in the transcript; 'stop' alone stops the agent's turn; the voice's own echo, a cough or an 'mm-hmm' never cut it (judged by the words, not the level). The agent thinks at low effort while voice mode is on (set live), back to its launch level after. Each reply the main agent writes from then on is said sentence by sentence as it streams, never the reply already on screen and never twice, and an open question is said with its options; the reply in the transcript is bright up to the word being said; a reply that cannot be said says so. Microphone mute, the voice picker and End on the surface. The sessions live above the conversation views (a root host per transport scope, one session per conversation): leaving a conversation closes its microphone (nothing said meanwhile is sent to it) while its voice finishes the reply it was saying — sentences not written yet included, never a later reply — and coming back listens again with no press; one voice speaks at a time in the page (the conversation switched to, speaking, silences the one left), and while a left conversation still speaks, an action-bar wave names it, with Open and Stop. Any agent message can be read aloud on demand (Read aloud, a row action; voice mode on or off — off, no microphone): from its start, a new reply taking the voice from it while voice mode is on; while a message is read, a click on a sentence of it moves the voice there, the heard part following. A conversation can be started by voice from a new-task composer (VoiceStartButton, the wave beside its mic; VoiceStartSurface in its place while it runs): a page-level ear (Core.Root) hears the first turn and launches the task with it as a spoken turn, keeps hearing while the task and its agent are made, and hands the microphone to the conversation — opened with voice mode on — at a quiet moment, with the turns said meanwhile sent once, in order. A failure while voice mode is on — the voice, the microphone or the reply's stream lost — files a voice-mode-failed report and a voice-mode log line, beside the yellow surface.",
  contributions: [
    Core.Root({ component: VoiceStartHost, scope: "page" }),
    // The sessions live above the conversation views, so leaving one lets
    // its voice finish the reply: one host per transport scope.
    Core.Root({ component: VoiceModeSessions, scope: "each" }),
    // While a conversation the user left still speaks: which, Open, Stop.
    ActionBar.Item({ id: "voice-away", component: VoiceAwayButton }),
    PromptEditorSlots.FloatingAction({
      id: "voice-mode",
      requires: [],
      component: VoiceModeEntry,
    }),
    Conversation.PromptTakeover({
      id: VOICE_TAKEOVER,
      requires: [],
      component: VoiceModeTakeover,
    }),
    // A spoken turn's note, in the user's bubble: transcript only — it is
    // addressed to the agent, and rides on that one turn.
    InlineChip.Tag(
      inlineChip({
        id: "voice-mode-spoken",
        pattern: VOICE_MODE_RE,
        surfaces: ["transcript"],
        modelText: "self-describing",
        sentOnly: true,
        // The token's body is a note over several lines.
        spansLines: true,
        component: SpokenChip,
      }),
    ),
    ConfigV2.WebRegister({ descriptor: voiceModeConfig }),
    Reports.KindView({
      match: "voice-mode-failed",
      component: VoiceModeFailedKindView,
    }),
    // Read aloud, on any agent message: on demand, voice mode on or off.
    JsonlRowActions.Item({ id: "read-aloud", component: ReadAloudAction }),
  ],
} satisfies PluginDefinition;
