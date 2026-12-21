import { useCallback, useSyncExternalStore } from "react";
import {
  releasePrompt,
  takeOverPrompt,
} from "@plugins/conversations/plugins/conversation-view/web";

/** The prompt takeover id (`Conversation.PromptTakeover`) voice mode draws under. */
export const VOICE_TAKEOVER = "voice-mode";

/**
 * Which conversations have voice mode on in this page — page state only,
 * never stored: a reload, or leaving the conversation, turns it off.
 *
 * The playback must start inside the user's press (a page may play sound
 * only in a gesture), and the press is the entry button's while the session
 * lives in the takeover: the takeover registers its `begin`, and `turnOn`
 * calls it in the same press.
 */
const on = new Set<string>();
const beginners = new Map<string, () => void>();
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

/** Voice mode on for `conversationId`, its surface in the prompt's place. Call in the press. */
export function turnOnVoiceMode(conversationId: string): void {
  if (!on.has(conversationId)) {
    on.add(conversationId);
    emit();
  }
  beginners.get(conversationId)?.();
  takeOverPrompt(conversationId, VOICE_TAKEOVER);
}

/** Voice mode off: the prompt back, the voice silenced. */
export function turnOffVoiceMode(conversationId: string): void {
  releasePrompt(conversationId, VOICE_TAKEOVER);
  // Turned on again later, a question still open is said again.
  saidQuestions.get(conversationId)?.clear();
  if (!on.delete(conversationId)) return;
  emit();
}

/** The prompt back to type in; voice mode stays on and keeps reading replies. */
export function showPromptInVoiceMode(conversationId: string): void {
  releasePrompt(conversationId, VOICE_TAKEOVER);
}

/** The voice surface back in the prompt's place. */
export function showVoiceSurface(conversationId: string): void {
  takeOverPrompt(conversationId, VOICE_TAKEOVER);
}

/** The takeover's `begin` (start playback in the press), for `turnOnVoiceMode`. */
export function registerVoiceBegin(
  conversationId: string,
  begin: () => void,
): () => void {
  beginners.set(conversationId, begin);
  return () => {
    if (beginners.get(conversationId) === begin)
      beginners.delete(conversationId);
  };
}

/**
 * The open questions already said, per conversation (tool-use ids): page
 * state, so a session mounted again — the user came back — never says one
 * twice.
 */
const saidQuestions = new Map<string, Set<string>>();

export function saidQuestionsOf(conversationId: string): Set<string> {
  let said = saidQuestions.get(conversationId);
  if (!said) {
    said = new Set();
    saidQuestions.set(conversationId, said);
  }
  return said;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useVoiceModeOn(conversationId: string): boolean {
  const read = useCallback(() => on.has(conversationId), [conversationId]);
  return useSyncExternalStore(subscribe, read, read);
}
