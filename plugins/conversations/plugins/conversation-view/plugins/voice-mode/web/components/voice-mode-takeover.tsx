import type { Conversation as ConversationRecord } from "@plugins/tasks/plugins/tasks-core/core";
import {
  showPromptInVoiceMode,
  turnOffVoiceMode,
  useVoiceModeOn,
} from "../internal/voice-mode-store";
import {
  useViewVoiceSession,
  useVoiceSessionView,
} from "../internal/voice-sessions-store";
import { VoiceSurface } from "./voice-surface";

/**
 * Voice mode in the conversation's pane (`Conversation.PromptTakeover`):
 * always mounted under the prompt, it keeps its conversation's session open
 * — the voice, the microphone — while the pane shows it, and draws the voice
 * surface while it holds the prompt's place. The session itself lives above
 * the view (`VoiceModeSessions`): leaving the conversation closes the
 * microphone and lets the voice finish the reply it is saying.
 */
export function VoiceModeTakeover({
  conversation,
  holds,
}: {
  conversation: ConversationRecord;
  holds: boolean;
}) {
  const id = conversation.id;
  useViewVoiceSession(conversation);
  const on = useVoiceModeOn(id);
  const view = useVoiceSessionView(id);
  if (!on || !holds || view === null) return null;
  return (
    <VoiceSurface
      mode={view.mode}
      line={view.line}
      onKeyboard={() => showPromptInVoiceMode(id)}
      onEnd={() => turnOffVoiceMode(id)}
    />
  );
}
