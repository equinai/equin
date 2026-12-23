import {
  rowAction,
  type RowAction,
} from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/plugins/row-actions/web";
import type { JsonlEvent } from "@plugins/conversations/plugins/transcript-source/core";
import {
  conversationPane,
  usePromptComposer,
} from "@plugins/conversations/plugins/conversation-view/web";
import { useSetConversationPromptDraft } from "@plugins/conversations/plugins/conversation-view/plugins/prompt-input/web";
import { draftFromSentTurn } from "@plugins/primitives/plugins/text-editor/plugins/inline-chip/web";
import { useGoBackToMessage, type RewindMode } from "../hooks/use-go-back";
import type { IconRef } from "@plugins/ui/plugins/icons/core";
import { symbol } from "@plugins/ui/plugins/icons/core";

const MODES: Record<RewindMode, { title: string; icon: IconRef }> = {
  rewind: { title: "Rewind to here", icon: symbol("undo") },
  fork: { title: "Fork from here", icon: symbol("call-split") },
};

/**
 * On each of the user's own messages: go back to just before it, either in this
 * conversation (Rewind to here) or in a new one (Fork from here) — two actions,
 * one per mode. Declared as data, so whichever the row-actions config puts behind
 * the `⋯` (Fork from here, by default) reads there as a labelled row. The
 * message's text lands in the prompt editor either way, ready to be rewritten.
 */
function useGoBackAction(
  event: JsonlEvent,
  mode: RewindMode,
): RowAction | null {
  const { convId } = conversationPane.useParams();
  const setConversationPromptDraft = useSetConversationPromptDraft();
  const composer = usePromptComposer();
  const { available, busy, run } = useGoBackToMessage({
    convId,
    uuid: event.kind === "user-text" ? event.uuid : undefined,
    // The message as the user wrote it: a token the code added to the turn
    // (`sentOnly`) does not come back with it. Rewound here, it goes into this
    // pane's prompt through the editor, which takes the focus with the caret
    // at its end — the row's button the user clicked leaves with the message,
    // and the focus would fall to the page (Ctrl+A then selected the whole
    // page). A fork's lands in the new conversation's stored draft.
    onBack: (id, text) => {
      // Nothing of it is a draft (a wrap-up they clicked): leave the prompt be.
      if (text === "") return;
      const draft = draftFromSentTurn(text);
      if (id === convId && composer) composer.replace(draft);
      else setConversationPromptDraft(id, draft);
    },
  });

  if (!available) return null;

  const { title, icon } = MODES[mode];
  return {
    kind: "button",
    icon,
    label: title,
    disabled: busy,
    onClick: () => void run(mode),
  };
}

function useRewindAction(event: JsonlEvent): RowAction | null {
  return useGoBackAction(event, "rewind");
}

function useForkFromMessageAction(event: JsonlEvent): RowAction | null {
  return useGoBackAction(event, "fork");
}

export function RewindAction({ event }: { event: JsonlEvent }) {
  return rowAction(useRewindAction(event));
}

export function ForkFromMessageAction({ event }: { event: JsonlEvent }) {
  return rowAction(useForkFromMessageAction(event));
}
