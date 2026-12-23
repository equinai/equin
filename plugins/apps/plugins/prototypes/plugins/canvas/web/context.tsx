import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useEventCallback } from "@plugins/primitives/plugins/latest-ref/web";
import {
  legacyDraftKeys,
  readDraft,
  writeDraft,
} from "@plugins/primitives/plugins/kept-state/web";
import {
  defineStore,
  useStore,
  type Store,
} from "@plugins/primitives/plugins/dom/plugins/web-storage/web";
import { isEmbeddedDocument } from "@plugins/primitives/plugins/embed/web";
import { ResourceErrorInline } from "@plugins/network/plugins/live/plugins/live-state/web";
import { useLive } from "@plugins/network/plugins/live/web";
import { Loading } from "@plugins/primitives/plugins/loading/web";
import { useToast } from "@plugins/shell/plugins/notifications/web";
import { useTransport } from "@plugins/primitives/plugins/networking/web";
import {
  type ContentUrl,
  contentUrlOver,
  useEndpointMutation,
} from "@plugins/infra/plugins/endpoints/web";
import type { ContentPath } from "@plugins/infra/plugins/endpoints/core";
import {
  prototypeDetailRoute,
  prototypesApp,
} from "@plugins/apps/plugins/prototypes/plugins/shell/core";
import {
  DEFAULT_PROTOTYPE_VIEWPORT,
  protoIdKind,
  prototypesList,
  prototypePicks,
  prototypeDocument,
  prototypeVersionDocument,
  pickedColor,
  picksOfVariantParam,
  resolvePicks,
  variantParam,
  setPrototypePicks,
  type OptionPicks,
  type PicksChange,
  type PrototypeMeta,
  type PrototypeOption,
  type PrototypeScene,
  type PrototypeVersion,
  type PrototypeViewport,
  type StoredPicks,
} from "@plugins/apps/plugins/prototypes/plugins/files/core";
import {
  canvasReducer,
  frameA,
  initialCanvasState,
  withLinkVariant,
  withUrlScene,
  isTransientAction,
  picksOf,
  previewedValue,
  type CanvasAction,
  type CanvasEffect,
  type CanvasState,
  type FrameId,
  type PrototypeFrame,
} from "./internal/canvas-model";
import {
  restoreCanvas,
  SavedCanvasSchema,
  serializeCanvas,
  type SavedCanvas,
} from "./internal/saved-canvas";
import { FrameSource, PrototypeDetailWrap } from "./slots";

/** A frame source as the header lists it. */
export interface CanvasSourceEntry {
  id: string;
  addLabel: string;
}

/**
 * Where a remembered canvas is saved: this browser TAB's sessionStorage, one
 * entry per pane instance and prototype. A reload reopens it; closing the tab
 * throws it away — a comparison is a throwaway, never carried to a new session.
 * Held for as long as the tab lives, however long that is.
 */
const savedCanvasStore = defineStore({
  owner: "prototypes.canvas",
  label: "Prototype canvases",
  area: "session",
  cap: "1 MB",
  ttl: Number.POSITIVE_INFINITY,
  whenFull: "evict-oldest",
  schema: SavedCanvasSchema,
  legacy: legacyDraftKeys("prototypes.canvas"),
});

type SavedCanvases = Store<SavedCanvas>;

/**
 * A canvas handed to the NEXT detail pane this browser tab opens on a
 * prototype, keyed by prototype ({@link openCanvasInApp}). Taken once: the pane
 * that takes it saves it as its own. Short-lived, so a hand-off whose
 * navigation never happened is not picked up by a later visit.
 */
const handedCanvasStore = defineStore({
  owner: "prototypes.canvas-handoff",
  pageWide: {
    reason:
      "a one-minute hand-off across a document load of this browser tab, taken by whichever page opens the prototype next",
  },
  label: "Prototype canvas hand-offs",
  area: "session",
  cap: "64 KB",
  ttl: 60_000,
  whenFull: "evict-oldest",
  schema: SavedCanvasSchema,
});

/**
 * Opens the prototype's canvas in the full app ON `state` — a document load
 * of `proto/<name>` in this browser tab, whose new pane opens on `state`
 * instead of frame A alone. The URL names only the prototype, so the canvas
 * goes through this tab's sessionStorage, which survives the load. For a
 * chromeless page (Present's new-tab page), which cannot navigate in-app.
 */
export function openCanvasInApp(name: string, state: CanvasState): void {
  const written = handedCanvasStore.write(name, serializeCanvas(state));
  if (!written.ok) {
    throw new Error(`Could not hand the canvas over: ${written.reason}`);
  }
  // A canvas whose frame A shows a variant of its own (`linkVariant`) opens
  // on that variant through the URL's `;variant=` — the pane follows the key,
  // and without it would put A back on the shared record. Likewise A's scene
  // (`;scene=`): without the key the pane would put A back on the start.
  const a = frameA(state.frames);
  const variant =
    state.linkVariant && a !== null && a.picks !== "shared"
      ? variantParam(a.picks)
      : undefined;
  const scene = a?.scene ?? undefined;
  window.location.assign(
    prototypeDetailRoute.link(prototypesApp, {
      name,
      ...(variant === undefined ? {} : { variant }),
      ...(scene === undefined ? {} : { scene }),
    }),
  );
}

/**
 * The canvas handed over for `name`, taken: saved under `slot` straight away,
 * so a second read of the same open (StrictMode runs initializers twice) finds
 * it there.
 */
function takeHandedCanvas(
  canvases: SavedCanvases,
  slot: string,
  name: string,
): CanvasState | null {
  const handed = handedCanvasStore.read(name);
  if (handed.kind === "none") return null;
  handedCanvasStore.remove(name);
  const restored = restoreCanvas(handed.value);
  if (restored.kind === "rejected") {
    console.warn(`Handed canvas for ${name} not opened: ${restored.reason}`);
    return null;
  }
  writeDraft(canvases, serializeCanvas(restored.state), {
    scope: slot,
  });
  return restored.state;
}

/**
 * The canvas saved under `slot` in this tab, else one handed over for `name`,
 * else a fresh one at `size` — the size the prototype declares.
 */
function openCanvas(
  canvases: SavedCanvases,
  slot: string,
  name: string,
  size: PrototypeViewport,
): CanvasState {
  const raw = readDraft(canvases, { scope: slot });
  if (raw === null) {
    return (
      takeHandedCanvas(canvases, slot, name) ?? initialCanvasState({ size })
    );
  }
  const restored = restoreCanvas(raw);
  if (restored.kind === "restored") return restored.state;
  // Written by an older shape of the canvas: open fresh, and say why.
  console.warn(`Saved canvas ${slot} not reopened: ${restored.reason}`);
  return initialCanvasState({ size });
}

export interface PrototypeDetailContextValue {
  /** The directory slug of the prototype this pane is showing. */
  name: string;
  /**
   * The prototype's ONE shared picks record (`prototypes.picks`), with this
   * pane's own not-yet-confirmed changes applied. Frame A shows it. Unjudged —
   * read a frame's picks through {@link useFramePicks}. Always known: the
   * provider renders nothing of the canvas until the record has loaded.
   */
  shared: StoredPicks;
  /** The canvas: frames, selection, size, zoom, layout. */
  canvas: CanvasState;
  /** The one way the canvas changes. */
  dispatch: (action: CanvasAction) => void;
  /** Close every frame but `id`, with an Undo toast. */
  keepOnly: (id: FrameId) => void;
  /**
   * How many times each frame was restarted (absent: never). A prototype
   * frame reloads its document from scratch whenever its count moves — its
   * origin's storage emptied first — so it is back at its initial state; a
   * source frame mounts its rendering afresh (a framed app reloads at the
   * page it was declared at).
   * Not part of the saved canvas: a reload starts every frame fresh anyway.
   */
  restarts: ReadonlyMap<FrameId, number>;
  /** Restart one frame (see `restarts`). */
  restart: (id: FrameId) => void;
  /** Every contributed frame source, in registration order. */
  sources: readonly CanvasSourceEntry[];
}

/** The canvas as the provider holds it: for one prototype, in one saved slot. */
interface Held {
  name: string;
  /** Where it is saved (`<pane instance>:<prototype>`), or `null` when it is not. */
  slot: string | null;
  state: CanvasState;
  /** The URL keys this state follows (see `url`). */
  keys: CanvasUrlKeys;
}

/**
 * The pane URL's keys about frame A (`undefined`: the key is absent):
 *
 * - `variant` (`;variant=`) — the variant A shows, as its own picks
 *   (`linkVariant`); absent, A shows the shared record;
 * - `scene` (`;scene=`) — the scene A opens on; absent, the page as it loads.
 */
export interface CanvasUrlKeys {
  variant: string | undefined;
  scene: string | undefined;
}

/**
 * The pane URL's frame-A keys, read and written. One `onChange` for both, so
 * a dispatch that moves both (another frame becoming A) rewrites the URL once.
 */
export interface CanvasUrl extends CanvasUrlKeys {
  /** Rewrite the keys (`undefined` removes one) — the URL entry replaced, not pushed. */
  onChange: (next: CanvasUrlKeys) => void;
}

const NO_URL_KEYS: CanvasUrlKeys = { variant: undefined, scene: undefined };

/**
 * The `;variant=` key `state` puts in the URL: frame A's picks that differ
 * from the defaults its document declares, or none while the canvas follows
 * the shared record.
 */
function variantParamOf(
  state: CanvasState,
  meta: PrototypeMeta | null,
): string | undefined {
  if (!state.linkVariant) return undefined;
  const a = frameA(state.frames);
  if (a === null || a.picks === "shared") return undefined;
  return variantParam(
    meta === null
      ? a.picks
      : resolvePicks(documentOptions(meta, a.version), a.picks),
  );
}

/** The `;scene=` key `state` puts in the URL: frame A's scene, if any. */
function sceneParamOf(state: CanvasState): string | undefined {
  return frameA(state.frames)?.scene ?? undefined;
}

const PrototypeDetailContext =
  createContext<PrototypeDetailContextValue | null>(null);

/**
 * The canvas state and the shared picks, for everything inside the detail pane
 * (its header actions included — the provider wraps `PaneChrome`) and for any
 * surface that mounts its own provider (Present's new-tab page).
 */
export function usePrototypeDetail(): PrototypeDetailContextValue {
  const ctx = useContext(PrototypeDetailContext);
  if (!ctx) {
    throw new Error(
      "usePrototypeDetail must be used within a PrototypeDetailProvider",
    );
  }
  return ctx;
}

interface PrototypeDetailProviderProps {
  name: string;
  /**
   * The pane instance to remember the canvas for (the pane's route-entry
   * `uuid`, which a reload restores): every change is saved under it in this
   * browser tab, and a reload reopens it. A new pane instance — another app tab,
   * another browser tab, a new visit — starts fresh at frame A. Omitted by a
   * surface that shows one given frame (Present's new-tab page), and ignored
   * inside an embedded document, so a framed copy of the app never writes.
   */
  remember?: string;
  /** The version frame A opens on — `null` (the default) for the live folder. Not with `remember`. */
  initialVersion?: PrototypeVersion | null;
  /**
   * Picks of frame A's OWN, instead of the shared record — for a surface that
   * shows one frame someone else had given local picks (Present's new-tab page).
   * Not with `remember`.
   */
  initialPicks?: StoredPicks;
  /**
   * The scene frame A opens on — for a surface that shows one frame someone
   * had on a scene (Present's new-tab page). Not with `remember`.
   */
  initialScene?: string | null;
  /**
   * The size the canvas opens at, instead of the one the prototype declares —
   * for a surface asked to show the frame at a given size (Present's
   * "Responsive, in a new browser tab"). Not with `remember`.
   */
  initialSize?: PrototypeViewport;
  /**
   * The pane URL's frame-A keys (only the detail pane passes them).
   * `;variant=`: present, frame A opens on that variant without touching the
   * shared record, and the key follows A's picks from then on; the Options
   * popover's "In URL" switch puts it in or takes it out. `;scene=`: frame A
   * opens on that scene, and the key follows A's scene from then on.
   */
  url?: CanvasUrl;
  children: ReactNode;
}

/**
 * The canvas for one prototype. A fresh canvas opens at the size the prototype
 * declares (`<meta name="prototype-viewport">`), and every frame shows the
 * user's picks, so the provider waits for both the prototype list and the
 * shared picks record before the canvas exists at all — a canvas at a stand-in
 * size, or a frame on the default variant, would be a claim that reverses
 * itself. A prototype the list does not have opens at the default size (the
 * pane then says "not found"); the picks read answers `no-such-prototype` for
 * it, never an error.
 */
export function PrototypeDetailProvider(
  props: PrototypeDetailProviderProps,
): ReactNode {
  // Keyed by prototype: the picks overlay below belongs to ONE prototype's
  // record, so pointing the pane at another one starts a fresh overlay rather
  // than replaying this one's unconfirmed picks onto it.
  return <DetailGate key={props.name} {...props} />;
}

function DetailGate(props: PrototypeDetailProviderProps): ReactNode {
  const { name } = props;
  // The whole list, and this prototype's declared size looked up in it once it
  // has loaded. A list change re-renders this gate and `DetailProvider`, but
  // not the canvas: `size` only SEEDS a canvas (the `useState` initializer, and
  // the re-open when the pane points at another prototype), and the context
  // value `DetailProvider` memoizes never depends on it — so a fresh `size`
  // object from a re-broadcast list moves nothing its consumers see.
  // Not-loaded is `loading` (no placeholder list), so the settle always
  // re-renders this gate.
  const list = useLive(prototypesList);

  // ONE shared record per prototype (`_picks/<id>.json` on the server), so the
  // variant frame A shows is the variant main, every worktree deploy, every
  // browser and the agents' CLI see — live. The write is predicted, so a chip
  // answers the click at once; a refused write is the rejection toast. Pending
  // until the record loads: a pick can only be made on top of the picks the
  // user can see.
  const stored = useLive(prototypePicks, { name });
  const { mutate: writePicks } = useEndpointMutation(setPrototypePicks);
  const writeShared = useCallback(
    (change: PicksChange) => writePicks({ params: { name }, body: change }),
    [writePicks, name],
  );

  if (list.status === "loading") return <Loading variant="block" />;
  if (list.status === "error") {
    return (
      <ResourceErrorInline
        variant="block"
        subject="the prototypes"
        error={list.error}
        refetch={list.refetch}
      />
    );
  }
  if (stored.status === "loading") return <Loading variant="block" />;
  if (stored.status === "error") {
    // A record that cannot be read stays broken until someone fixes it, so it
    // renders the error naming the problem — never a spinner that never ends.
    return (
      <ResourceErrorInline
        variant="block"
        error={stored.error}
        refetch={stored.refetch}
      />
    );
  }
  const meta = list.data.find((p) => p.name === name) ?? null;
  const answer = stored.data;
  if (
    answer.kind === "no-such-prototype" &&
    meta !== null &&
    protoIdKind.is(name)
  ) {
    // The list has the folder and the picks read did not see it: the two
    // reads crossed a mint. The watcher re-answers the picks of every folder
    // that moved, so this settles on its own. (A listed folder whose name is
    // no minted id can hold no picks at all — its PUT is a 404 — so it opens
    // on nothing picked below, never on a wait that cannot end.)
    return <Loading variant="block" />;
  }
  const size = meta?.viewport ?? DEFAULT_PROTOTYPE_VIEWPORT;
  return (
    <DetailProvider
      {...props}
      meta={meta}
      size={size}
      // No such prototype: either the list has none either, so every body
      // under this provider draws "Prototype not found", or it is a hand-made
      // folder with no minted id, which cannot be picked on — nothing picked.
      stored={answer.kind === "found" ? answer.value : NOTHING_PICKED}
      writeShared={writeShared}
    />
  );
}

/** The picks of a prototype that does not exist. */
const NOTHING_PICKED: StoredPicks = {};

function DetailProvider({
  name,
  size,
  stored,
  writeShared,
  remember,
  initialVersion = null,
  initialPicks,
  initialScene = null,
  initialSize,
  url,
  meta,
  children,
}: PrototypeDetailProviderProps & {
  meta: PrototypeMeta | null;
  size: PrototypeViewport;
  stored: StoredPicks;
  writeShared: (change: PicksChange) => void;
}) {
  const contributed = FrameSource.useContributions();
  const toast = useToast();
  const sources = useMemo<CanvasSourceEntry[]>(
    () =>
      contributed.flatMap((c) =>
        typeof c.match === "string"
          ? [{ id: c.match, addLabel: c.addLabel }]
          : [],
      ),
    [contributed],
  );

  const shared = stored;

  // The canvas belongs to ONE prototype in ONE pane instance: held with both,
  // so opening another opens its own canvas without an effect resetting
  // anything. The prototype is part of the slot because a pane instance can be
  // pointed at another prototype in place. A saved canvas is read synchronously
  // here, so the first paint is already it rather than the defaults swapped out
  // a moment later.
  const canvases = useStore(savedCanvasStore);
  const slot =
    remember !== undefined && !isEmbeddedDocument()
      ? `${remember}:${name}`
      : null;
  const urlParam = url?.variant;
  const urlScene = url?.scene;
  const keys: CanvasUrlKeys =
    url === undefined ? NO_URL_KEYS : { variant: urlParam, scene: urlScene };
  // The canvas on the variant the URL names — or back on the shared record
  // when it names none. Never a write of the record.
  const followVariant = (state: CanvasState): CanvasState => {
    if (url === undefined) return state;
    if (urlParam === undefined) {
      return state.linkVariant ? withLinkVariant(state, null, shared) : state;
    }
    return withLinkVariant(state, picksOfVariantParam(urlParam), shared);
  };
  // Frame A on the scene the URL names — or on the start when it names none.
  const followScene = (state: CanvasState): CanvasState =>
    url === undefined ? state : withUrlScene(state, urlScene ?? null);
  const followUrl = (state: CanvasState): CanvasState =>
    followScene(followVariant(state));
  const open = (): Held => ({
    name,
    slot,
    keys,
    state: followUrl(
      slot !== null
        ? openCanvas(canvases, slot, name, size)
        : initialCanvasState({
            size: initialSize ?? size,
            version: initialVersion,
            picks: initialPicks ?? "shared",
            scene: initialScene,
          }),
    ),
  });
  const [held, setHeld] = useState<Held>(open);
  let current = held;
  if (held.name !== name || held.slot !== slot) {
    // Another prototype or pane instance: its canvas, set during render
    // (React's "adjust state on a prop change" pattern) rather than by an
    // effect after paint.
    current = open();
    setHeld(current);
  } else if (
    url !== undefined &&
    (held.keys.variant !== urlParam || held.keys.scene !== urlScene)
  ) {
    // The URL's variant or scene changed under the pane (a chip naming another
    // variant or scene of this prototype, Back): frame A follows it — each key
    // only when it is the one that moved.
    let state = held.state;
    if (held.keys.variant !== urlParam) state = followVariant(state);
    if (held.keys.scene !== urlScene) state = followScene(state);
    current = { ...held, keys, state };
    setHeld(current);
  }
  const canvas = current.state;
  // The latest state a dispatch produced, and the rendered state it chained
  // from — two dispatches in one event must chain, not both start from the
  // render's snapshot. Once the next render lands, `from` no longer matches
  // and the rendered state is the truth again.
  const latest = useRef<{ from: object; state: CanvasState } | null>(null);

  const runEffect = useCallback(
    (effect: CanvasEffect) => {
      switch (effect.kind) {
        case "setShared":
          writeShared({
            kind: "set",
            option: effect.option,
            value: effect.value,
          });
          return;
        case "resetShared":
          writeShared({ kind: "reset" });
          return;
        case "replaceShared":
          writeShared({ kind: "reset" });
          for (const [option, value] of Object.entries(effect.picks)) {
            writeShared({ kind: "set", option, value });
          }
          return;
      }
    },
    [writeShared],
  );

  const currentState = (): CanvasState =>
    latest.current?.from === current ? latest.current.state : canvas;
  const sharedSnapshot = (): StoredPicks => shared;

  const dispatch = useEventCallback((action: CanvasAction) => {
    const before = currentState();
    const { state, effects } = canvasReducer(before, action, sharedSnapshot());
    if (state === before && effects.length === 0) return;
    latest.current = { from: current, state };
    const next: CanvasUrlKeys =
      url === undefined
        ? NO_URL_KEYS
        : { variant: variantParamOf(state, meta), scene: sceneParamOf(state) };
    setHeld({ name, slot, state, keys: next });
    if (
      url !== undefined &&
      (next.variant !== urlParam || next.scene !== urlScene)
    ) {
      url.onChange(next);
    }
    // A drag's preview changes every move and is never saved.
    if (slot !== null && !isTransientAction(action)) {
      writeDraft(canvases, serializeCanvas(state), { scope: slot });
    }
    for (const effect of effects) runEffect(effect);
  });

  const keepOnly = useEventCallback((id: FrameId) => {
    const before = currentState();
    const snapshot = sharedSnapshot();
    const closed = before.frames.length - 1;
    if (closed < 1) return;
    dispatch({ type: "keepOnly", id });
    toast({
      type: "prototypes-frames-closed",
      title: `Closed ${String(closed)} other frame${closed === 1 ? "" : "s"}`,
      description: "",
      category: "confirmations",
      liveAction: {
        label: "Undo",
        onClick: () =>
          dispatch({ type: "restore", state: before, shared: snapshot }),
      },
    });
  });

  const [restarts, setRestarts] = useState<ReadonlyMap<FrameId, number>>(
    () => new Map(),
  );
  const restart = useCallback(
    (id: FrameId) =>
      setRestarts((prev) => new Map(prev).set(id, (prev.get(id) ?? 0) + 1)),
    [],
  );

  const value = useMemo<PrototypeDetailContextValue>(
    () => ({
      name,
      shared,
      canvas,
      dispatch,
      keepOnly,
      restarts,
      restart,
      sources,
    }),
    [name, shared, canvas, dispatch, keepOnly, restarts, restart, sources],
  );
  return (
    <PrototypeDetailContext.Provider value={value}>
      <PrototypeDetailWrap.Wrap>{children}</PrototypeDetailWrap.Wrap>
    </PrototypeDetailContext.Provider>
  );
}

/** The options `version` declares — the live page's (`meta`) for `null`. */
export function documentOptions(
  meta: PrototypeMeta,
  version: PrototypeVersion | null,
): readonly PrototypeOption[] {
  return version?.options ?? meta.options;
}

/** The scenes `version` declares — the live page's (`meta`) for `null`. */
export function documentScenes(
  meta: PrototypeMeta,
  version: PrototypeVersion | null,
): readonly PrototypeScene[] {
  return version?.scenes ?? meta.scenes;
}

/**
 * What a prototype frame's scene is against ITS document's declaration (a
 * recorded version's own scenes, or the live page's): the `start` (no scene),
 * a declared `scene`, or a name the document does not declare — a stale link,
 * or a version from before the scene existed — which the frame shows as its
 * start, with a notice saying so.
 */
export type FrameScene =
  | { kind: "start" }
  | { kind: "scene"; scene: PrototypeScene }
  | { kind: "undeclared"; name: string };

export function frameSceneOf(
  frame: PrototypeFrame,
  meta: PrototypeMeta,
): FrameScene {
  if (frame.scene === null) return { kind: "start" };
  const scene = documentScenes(meta, frame.version).find(
    (s) => s.name === frame.scene,
  );
  return scene === undefined
    ? { kind: "undeclared", name: frame.scene }
    : { kind: "scene", scene };
}

/**
 * The picks a prototype frame shows, as STORED: frame A's are the shared
 * record, every other frame's its own.
 */
export function useFrameStoredPicks(frame: PrototypeFrame): StoredPicks {
  const { shared } = usePrototypeDetail();
  return picksOf(frame, shared);
}

/**
 * The picks that apply to a frame's document: its stored picks still valid
 * against THAT document's declaration (a recorded version's own options, or
 * the live page's), defaults left out.
 */
export function useFramePicks(
  frame: PrototypeFrame,
  meta: PrototypeMeta,
): OptionPicks {
  const stored = useFrameStoredPicks(frame);
  const options = documentOptions(meta, frame.version);
  return useMemo(() => resolvePicks(options, stored), [options, stored]);
}

/** Every prototype frame's stored picks, `"shared"` read from the record. */
export function useStoredPicksOf(): (frame: PrototypeFrame) => StoredPicks {
  const { shared } = usePrototypeDetail();
  return useCallback((frame) => picksOf(frame, shared), [shared]);
}

/**
 * THE url of a prototype frame's document: its version under its picks, over
 * the subtree's transport — a `ContentFrame` loads it by URL (its
 * sub-resources too), on the transport's content serving (`contentUrlOver`):
 * the prototype's own origin on the content host on the desktop, an in-browser
 * server's frames through its Service Worker in the demo; `unavailable` /
 * `unsupported` where neither serves it, `failed` where that did not start.
 * The whole-page probe frame loads the same url.
 *
 * A color pick alone never changes it: colors are painted into the loaded
 * document live (`useFrameColorVars`), so a drag never reloads the frame. The
 * url carries the color picks as of its last change for another reason — a
 * choice pick, a version step or an edit — so the document it loads comes
 * back server-stamped with them, with no flash of the default colors.
 *
 * A declared scene's fragment (`#…`) ends the url, so the document opens on
 * that scene (a prototype reads its hash once, at load): a scene change is a
 * new document, loaded behind the one on screen like any other. An undeclared
 * scene adds nothing — the frame shows its start (and says so).
 */
export function useFrameSrc(
  frame: PrototypeFrame,
  meta: PrototypeMeta,
): ContentUrl {
  const transport = useTransport();
  const stored = useFrameStoredPicks(frame);
  const options = documentOptions(meta, frame.version);
  // What the url depends on: everything but the color picks.
  const keyed = contentUrlOver(
    transport,
    prototypeDocumentAsset(
      meta,
      frame.version,
      withoutColorPicks(options, stored),
    ),
  );
  const scene = frameSceneOf(frame, meta);
  const fragment = scene.kind === "scene" ? scene.scene.fragment : "";
  const key = keyed.kind === "ready" ? keyed.url + fragment : null;
  const src = withFragment(
    contentUrlOver(
      transport,
      prototypeDocumentAsset(meta, frame.version, stored),
    ),
    fragment,
  );
  const [held, setHeld] = useState({ key, src });
  if (held.key === key) return held.src;
  // Set during render (React's "adjust state on a prop change" pattern), so
  // the new document starts loading in this very commit.
  setHeld({ key, src });
  return src;
}

/**
 * `src` ending in `fragment` (`#…`, or `""` for none). Only the fragment is
 * added: the document — and so the origin the content host serves it on — is
 * the one `contentUrlOver` minted.
 */
function withFragment(src: ContentUrl, fragment: string): ContentUrl {
  return src.kind === "ready" && fragment !== ""
    ? { ...src, url: src.url + fragment }
    : src;
}

/** `stored` without the picks of `options`' color options. */
function withoutColorPicks(
  options: readonly PrototypeOption[],
  stored: StoredPicks,
): StoredPicks {
  const colors = new Set(
    options.filter((o) => o.kind === "color").map((o) => o.name),
  );
  if (colors.size === 0) return stored;
  return Object.fromEntries(
    Object.entries(stored).filter(([name]) => !colors.has(name)),
  );
}

/**
 * The color every color option paints in a frame's document right now, as
 * `#rrggbb` keyed by option name: the drag's preview, else the pick, else the
 * page's default. What `PrototypeFrame` sets on the document's `<html>` as
 * `--<name>`, so a color repaints without a reload.
 */
export function useFrameColorVars(
  frame: PrototypeFrame,
  meta: PrototypeMeta,
): Readonly<Record<string, string>> {
  const { canvas } = usePrototypeDetail();
  const picks = useFramePicks(frame, meta);
  const options = documentOptions(meta, frame.version);
  const vars: Record<string, string> = {};
  for (const option of options) {
    if (option.kind !== "color") continue;
    const preview = previewedValue(canvas, frame.id, option.name);
    vars[option.name] = pickedColor(
      option,
      preview === null ? picks : { ...picks, [option.name]: preview },
    );
  }
  return vars;
}

/**
 * The address of one document of the prototype — `version`, or the live folder for
 * `null` — under `stored` picks, judged against the options THAT version
 * declares.
 *
 * - live: its `index.html`, cache-busted by `meta.rev` (a hash of this
 *   prototype's own files), so an agent's edit reloads the frame — and an edit
 *   to another prototype, or a backend restart, does not.
 * - a recorded version: its frozen document. No cache-bust, since a sha
 *   addresses content that never changes.
 */
export function prototypeDocumentAsset(
  meta: PrototypeMeta,
  version: PrototypeVersion | null,
  stored: StoredPicks,
): ContentPath {
  const resolved = resolvePicks(documentOptions(meta, version), stored);
  return version === null
    ? prototypeDocument(meta.name, { v: meta.rev, picks: resolved })
    : prototypeVersionDocument(meta.name, version.sha, { picks: resolved });
}
