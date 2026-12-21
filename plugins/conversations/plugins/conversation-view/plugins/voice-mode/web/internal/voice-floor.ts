import { useCallback, useSyncExternalStore } from "react";

/**
 * Which conversation's voice may speak in this page: one at a time, so two
 * voices never talk at once (a conversation left while its reply is still
 * said, and the one switched to). Page-wide, across transport scopes: there
 * is one pair of speakers.
 *
 * A session holds the floor while it has something to say (`busy`). A
 * viewed conversation always takes it, and keeps it from any conversation
 * the user left; between two viewed ones (two panes) the newest to have
 * something to say wins. A conversation the user left takes it only when
 * nobody holds it, and yields it to anyone.
 */
let floor: { holder: string; away: boolean } | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

/**
 * `conversationId` has something to say. Viewed: it takes the floor. Away:
 * it keeps the floor it holds (now marked away) or takes a free one — false
 * means someone else holds it, and it must yield.
 */
export function takeVoiceFloor(
  conversationId: string,
  { away }: { away: boolean },
): boolean {
  if (floor?.holder === conversationId) {
    if (floor.away !== away) {
      floor = { holder: conversationId, away };
      emit();
    }
    return true;
  }
  if (away && floor !== null) return false;
  floor = { holder: conversationId, away };
  emit();
  return true;
}

/** `conversationId`'s voice is quiet: the floor is free (if it held it). */
export function releaseVoiceFloor(conversationId: string): void {
  if (floor?.holder !== conversationId) return;
  floor = null;
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Another conversation holds the floor in a way that silences this one: any
 * holder when this one was left, a viewed holder when it is viewed.
 */
export function useFloorTakenFrom(
  conversationId: string,
  { away }: { away: boolean },
): boolean {
  const read = useCallback(
    () =>
      floor !== null &&
      floor.holder !== conversationId &&
      (away || !floor.away),
    [conversationId, away],
  );
  return useSyncExternalStore(subscribe, read, read);
}
