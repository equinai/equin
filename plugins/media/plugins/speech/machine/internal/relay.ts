import type { ServerWebSocket } from "bun";
import type {
  WsData,
  WsHandler,
} from "@plugins/framework/plugins/server-core/core";
import {
  SPEECH_WS_PATH,
  SpeechOpenSchema,
  speechEngine,
  speechVoice,
  turnEngine,
  voiceEngine,
  type SpeechEngine,
  type SpeechOpen,
  type TranscribeHostMessage,
  type SpeechHostOpen,
} from "../../core";
import { prepareSpeechSession, SpeechUnavailableError } from "./host";

/**
 * The backend's relay for one speech session: the page's socket (through the
 * gateway) ⇄ one socket to this backend's speech host over its Unix socket.
 * Messages pass through untouched — JSON stays text, PCM stays binary — so
 * the wire (`core/protocol.ts`) is spoken end to end. The relay reads only
 * the first message (`open`), which it sends the host as `SpeechHostOpen`
 * with the engine's model folder (and for `speak`, the voice's engine and its
 * name for the voice); it speaks only `error`: when there is no
 * host to reach, or the host's socket ends the session without a clean close
 * (the host died mid-session). It then closes the page's socket, which the
 * page reads as the session's end — never a cue to reconnect.
 */

type Client = ServerWebSocket<WsData>;

interface Relay {
  host: WebSocket | null;
  /**
   * Client messages received before the host socket opened, in order; the
   * first is the page's `open`, replaced by the host's once resolved.
   */
  pending: (string | Uint8Array<ArrayBuffer>)[];
  started: boolean;
  closed: boolean;
}

const relays = new WeakMap<Client, Relay>();

function sendError(ws: Client, err: unknown): void {
  // The error message is the same on both capabilities' wires.
  const event: TranscribeHostMessage =
    err instanceof SpeechUnavailableError
      ? { t: "error", kind: err.kind, message: err.message }
      : {
          t: "error",
          kind: "failed",
          message: err instanceof Error ? err.message : String(err),
        };
  ws.send(JSON.stringify(event));
}

function fail(ws: Client, relay: Relay, err: unknown): void {
  if (relay.closed) return;
  if (!(err instanceof SpeechUnavailableError && err.kind !== "failed")) {
    console.error("[speech] session failed:", err);
  }
  sendError(ws, err);
  relay.closed = true;
  ws.close(1000, "speech unavailable");
}

function connect(ws: Client, relay: Relay, socketPath: string): void {
  const host = new WebSocket(`ws+unix://${socketPath}:${SPEECH_WS_PATH}`);
  host.binaryType = "arraybuffer";
  relay.host = host;
  host.onopen = () => {
    for (const msg of relay.pending) host.send(msg);
    relay.pending = [];
  };
  host.onmessage = (e: MessageEvent<string | ArrayBuffer>) => {
    if (relay.closed) return;
    ws.send(typeof e.data === "string" ? e.data : new Uint8Array(e.data));
  };
  host.onclose = (e: CloseEvent) => {
    relay.host = null;
    if (relay.closed) return;
    if (e.code !== 1000) {
      // The host process died or dropped the session: say so, rather than
      // leave the page to guess from a bare close.
      fail(
        ws,
        relay,
        new Error(
          `The speech host ended the session (close ${e.code}${e.reason ? `: ${e.reason}` : ""}).`,
        ),
      );
      return;
    }
    relay.closed = true;
    ws.close(1000, "speech session ended");
  };
  host.onerror = () => {
    // Followed by `close`; say why on the page's socket first.
    fail(ws, relay, new Error("The speech host's socket failed."));
  };
}

/**
 * The engines a page's `open` runs on (its own, then a transcribe session's
 * turn engine), and the host's `open` once their folders are known, in that
 * order.
 */
function resolveOpen(open: SpeechOpen): {
  engines: [SpeechEngine, ...SpeechEngine[]];
  hostOpen: (modelDirs: readonly string[]) => SpeechHostOpen;
} {
  if (open.capability === "speak") {
    const voice = speechVoice(open.voice);
    const engine = voiceEngine(voice);
    return {
      engines: [engine],
      hostOpen: ([modelDir]) => ({
        ...open,
        engine: engine.id,
        engineVoice: voice.engineVoice,
        modelDir: folder(modelDir),
      }),
    };
  }
  const engine = speechEngine(open.engine);
  if (engine.capability !== "transcribe") {
    throw new Error(
      `engine "${engine.id}" does ${engine.capability}, not ${open.capability}`,
    );
  }
  // Every transcribe session runs its engine's voice detector.
  const { vad } = engine;
  if (open.turn === undefined)
    return {
      engines: [engine, vad],
      hostOpen: ([modelDir, vadModelDir]) => ({
        ...open,
        modelDir: folder(modelDir),
        vadModelDir: folder(vadModelDir),
      }),
    };
  const turn = turnEngine(open.turn);
  return {
    engines: [engine, vad, turn],
    hostOpen: ([modelDir, vadModelDir, turnModelDir]) => ({
      ...open,
      modelDir: folder(modelDir),
      vadModelDir: folder(vadModelDir),
      turnModelDir: folder(turnModelDir),
    }),
  };
}

function folder(dir: string | undefined): string {
  if (dir === undefined)
    throw new Error("[speech] an engine's model folder was not resolved");
  return dir;
}

/**
 * The first message names the engine (or the voice, whose engine it is):
 * ready the host for it, then send the host its `open` with the engine's
 * model folder.
 */
function start(ws: Client, relay: Relay, first: string): void {
  relay.started = true;
  let resolved: ReturnType<typeof resolveOpen>;
  try {
    resolved = resolveOpen(SpeechOpenSchema.parse(JSON.parse(first)));
  } catch (err) {
    fail(ws, relay, err);
    return;
  }
  prepareSpeechSession(resolved.engines).then(
    ({ modelDirs, socketPath }) => {
      if (relay.closed) return;
      const hostOpen = resolved.hostOpen(modelDirs);
      relay.pending[0] = JSON.stringify(hostOpen);
      connect(ws, relay, socketPath);
    },
    (err: unknown) => fail(ws, relay, err),
  );
}

export const speechRelay: WsHandler = {
  open(ws) {
    relays.set(ws, { host: null, pending: [], started: false, closed: false });
  },
  message(ws, raw) {
    const relay = relays.get(ws);
    if (!relay || relay.closed) return;
    const msg = typeof raw === "string" ? raw : new Uint8Array(raw);
    const host = relay.host;
    if (host && host.readyState === WebSocket.OPEN) {
      host.send(msg);
      return;
    }
    relay.pending.push(msg);
    if (!relay.started) {
      if (typeof msg !== "string") {
        fail(ws, relay, new Error("A speech session starts with `open`."));
        return;
      }
      start(ws, relay, msg);
    }
  },
  close(ws) {
    const relay = relays.get(ws);
    if (!relay) return;
    relays.delete(ws);
    relay.closed = true;
    relay.host?.close(1000, "client left");
  },
};
