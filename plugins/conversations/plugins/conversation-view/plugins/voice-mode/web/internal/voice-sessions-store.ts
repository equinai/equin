import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  transportScoped,
  useTransportScoped,
} from "@plugins/primitives/plugins/networking/web";
import type { Conversation as ConversationRecord } from "@plugins/tasks/plugins/tasks-core/core";
import type { VoiceMode } from "./use-voice-mode";
import type { VoiceLine } from "../components/voice-surface";

/** What a session shows its conversation's takeover: the surface's inputs. */
export interface VoiceSessionView {
  mode: VoiceMode;
  line: VoiceLine;
}

/**
 * Voice mode's sessions, one per conversation, held above the conversation
 * view (`VoiceModeSessions`, a root host per transport scope) so leaving the
 * view does not cut the voice: the voice finishes the reply it was saying.
 *
 * - A takeover **views** its conversation while mounted (`useViewVoiceSession`):
 *   the session lives, with its microphone open while voice mode is on.
 * - A session **busy** away from every view (something still to be heard)
 *   lives on, microphone closed, until it is quiet — then it is unmounted.
 *
 * Per transport (`transportScoped`): a session reads and writes its
 * conversation's own server.
 */
export class VoiceSessions {
  /** Per conversation, the takeovers viewing it and the record each holds. */
  private readonly viewers = new Map<string, Map<symbol, ConversationRecord>>();
  /** The last record seen per conversation (a session away keeps reading it). */
  private readonly records = new Map<string, ConversationRecord>();
  private readonly busy = new Set<string>();
  private readonly views = new Map<string, VoiceSessionView>();
  private readonly listeners = new Set<() => void>();
  /** The held set, rebuilt on change (a stable value for `useSyncExternalStore`). */
  private heldCache: readonly HeldSession[] = [];
  private awayCache: readonly AwayVoice[] = [];

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private emit(): void {
    this.heldCache = [...this.records.values()]
      .filter((c) => this.viewers.has(c.id) || this.busy.has(c.id))
      .map((c) => ({ conversation: c, viewed: this.viewers.has(c.id) }));
    this.awayCache = this.heldCache
      .filter((h) => !h.viewed)
      .map((h) => ({
        conversation: h.conversation,
        silence: () => this.views.get(h.conversation.id)?.mode.silence(),
      }));
    for (const listener of this.listeners) listener();
  }

  /**
   * `owner` views `conversation` (a newer record of it replaces the one it
   * held). Answers the release: `owner` stops viewing it.
   */
  view(owner: symbol, conversation: ConversationRecord): () => void {
    const id = conversation.id;
    const of = this.viewers.get(id) ?? new Map();
    of.set(owner, conversation);
    this.viewers.set(id, of);
    this.records.set(id, conversation);
    this.emit();
    return () => {
      const viewing = this.viewers.get(id);
      if (!viewing?.delete(owner)) return;
      if (viewing.size === 0) this.viewers.delete(id);
      this.forgetIfGone(id);
      this.emit();
    };
  }

  setBusy(conversationId: string, busy: boolean): void {
    if (busy === this.busy.has(conversationId)) return;
    if (busy) this.busy.add(conversationId);
    else this.busy.delete(conversationId);
    this.forgetIfGone(conversationId);
    this.emit();
  }

  publish(conversationId: string, view: VoiceSessionView | null): void {
    if (view === null) this.views.delete(conversationId);
    else this.views.set(conversationId, view);
    // Only its own takeovers hear it: a view changes every frame.
    const listeners = this.viewListeners.get(conversationId);
    if (listeners) for (const listener of listeners) listener();
  }

  private readonly viewListeners = new Map<string, Set<() => void>>();

  subscribeView(conversationId: string, listener: () => void): () => void {
    const of = this.viewListeners.get(conversationId) ?? new Set();
    of.add(listener);
    this.viewListeners.set(conversationId, of);
    return () => {
      of.delete(listener);
      if (of.size === 0) this.viewListeners.delete(conversationId);
    };
  }

  viewOf(conversationId: string): VoiceSessionView | null {
    return this.views.get(conversationId) ?? null;
  }

  held = (): readonly HeldSession[] => this.heldCache;

  /**
   * The root hosts mounted over this transport, oldest first: scopes that
   * share a transport each mount one (`scope: "each"`), and only the first
   * runs the sessions — two would open two voices per conversation.
   */
  private hosts: symbol[] = [];

  addHost(host: symbol): () => void {
    this.hosts = [...this.hosts, host];
    this.emit();
    return () => {
      this.hosts = this.hosts.filter((h) => h !== host);
      this.emit();
    };
  }

  runningHost = (): symbol | null => this.hosts[0] ?? null;
  away = (): readonly AwayVoice[] => this.awayCache;

  private forgetIfGone(conversationId: string): void {
    if (this.viewers.has(conversationId) || this.busy.has(conversationId))
      return;
    this.records.delete(conversationId);
  }
}

/** A session the host keeps mounted. */
export interface HeldSession {
  conversation: ConversationRecord;
  /** A takeover of it is mounted: the user sees it. */
  viewed: boolean;
}

/** A conversation the user left whose voice is still finishing. */
export interface AwayVoice {
  conversation: ConversationRecord;
  silence: () => void;
}

const sessions = transportScoped(() => new VoiceSessions());

function useSessions(): VoiceSessions {
  return useTransportScoped(sessions);
}

/** The takeover views `conversation` while mounted: its session lives, its microphone open. */
export function useViewVoiceSession(conversation: ConversationRecord): void {
  const store = useSessions();
  const [owner] = useState(() => Symbol(conversation.id));
  // A newer record of the same conversation replaces the one held; the
  // release only runs when the conversation (or the store) changes, so the
  // session is never let go between two records.
  const id = conversation.id;
  const releaseRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    releaseRef.current = store.view(owner, conversation);
  }, [store, owner, conversation]);
  useEffect(
    () => () => {
      releaseRef.current?.();
      releaseRef.current = null;
    },
    [store, owner, id],
  );
}

const NONE: readonly HeldSession[] = [];

/**
 * The sessions this root host mounts: those held over its transport, when it
 * is the host that runs them (the first mounted there), else none.
 */
export function useHeldVoiceSessions(): readonly HeldSession[] {
  const store = useSessions();
  const [host] = useState(() => Symbol("voice-mode-sessions"));
  useEffect(() => store.addHost(host), [store, host]);
  const runs =
    useSyncExternalStore(
      store.subscribe,
      store.runningHost,
      store.runningHost,
    ) === host;
  const held = useSyncExternalStore(store.subscribe, store.held, store.held);
  return runs ? held : NONE;
}

/** The voices still finishing for conversations the user left. */
export function useAwayVoices(): readonly AwayVoice[] {
  const store = useSessions();
  return useSyncExternalStore(store.subscribe, store.away, store.away);
}

/** What `conversationId`'s session shows (null: none yet). */
export function useVoiceSessionView(
  conversationId: string,
): VoiceSessionView | null {
  const store = useSessions();
  const subscribe = useCallback(
    (listener: () => void) => store.subscribeView(conversationId, listener),
    [store, conversationId],
  );
  const read = useCallback(
    () => store.viewOf(conversationId),
    [store, conversationId],
  );
  return useSyncExternalStore(subscribe, read, read);
}

/** The session's side: what it shows, and whether it is still busy. */
export function usePublishVoiceSession(
  conversationId: string,
  view: VoiceSessionView,
  busy: boolean,
): void {
  const store = useSessions();
  // Every render: the surface follows the voice frame by frame.
  useEffect(() => {
    store.publish(conversationId, view);
  });
  useEffect(() => {
    store.setBusy(conversationId, busy);
  }, [store, conversationId, busy]);
  useEffect(
    () => () => {
      store.publish(conversationId, null);
      store.setBusy(conversationId, false);
    },
    [store, conversationId],
  );
}
