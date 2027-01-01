import { Layer } from "@plugins/primitives/plugins/css/plugins/layer/web";
/**
 * PianoRollCanvas — the React ↔ Pixi bridge. Owns the `Application` lifecycle
 * and forwards every prop change to the imperative {@link PianoRollScene}
 * handle through narrow, separately-keyed layout effects. The per-frame cursor
 * is NOT a prop: the parent subscribes to the cursor store and calls
 * `scene.setScroll` directly (see piano-roll.tsx `applyCursor`), so a frame
 * never re-renders this component. These effects fire only on real input
 * changes (resize, score, seek, labels, theme).
 *
 * THE SCENE NEVER LEAVES THIS COMPONENT. The scroll comes in as a feed the
 * canvas subscribes to while its scene lives, and whatever else draws into the
 * scene (the FX) is rendered as this component's `children(pixi)` — so it
 * unmounts in the same commit as the canvas, before the deferred destroy below.
 * A handle given to the parent outlived the scene by one render after a GPU
 * loss remount, and a cursor tick in that window crashed in a destroyed
 * container (report-1796755667-v565lk).
 *
 * LIFECYCLE (the #1 Pixi-v8-in-React footgun): `Application.init()` is async,
 * but StrictMode double-mounts effects synchronously — destroying the app
 * before init settles crashes inside Pixi, and destroying it never leaks a
 * WebGL context. The fix is the plan's disposed-flag pattern: cleanup flips
 * `disposed` immediately (so the init continuation becomes a no-op) and chains
 * the actual destroy AFTER the init promise settles.
 *
 * The canvas is transparent (`backgroundAlpha: 0` — the lane div's own ground
 * shows through, which is what lets the active LOOK paint the lane in CSS,
 * paper grain and all, without a Pixi layer under the notes) and inert
 * (`pointer-events: none`, all Pixi event features off) — drag-to-scrub and
 * every other interaction stays on the DOM lane wrapper.
 */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useLatestRef } from "@plugins/primitives/plugins/latest-ref/web";
import { Application, isWebGLSupported, isWebGPUSupported } from "pixi.js";
import { clientLog } from "@plugins/primitives/plugins/log-channels/web";
import type {
  Note,
  PitchGuide,
} from "@plugins/apps/plugins/sonata/plugins/score/core";
import type { SonataLook } from "@plugins/apps/plugins/sonata/plugins/look/core";
import type { NoteVisual } from "../../components/geometry";
import type { GridStyle } from "../../../shared/config";
import type { BarMarker } from "./grid";
import { createPianoRollScene, type PianoRollScene } from "./scene";
import { loadLabelFonts } from "./labels";
import type { ScrollFeed } from "./scroll-feed";
import { useColorScheme } from "@plugins/primitives/plugins/css/plugins/theme-boundary/web";

export interface PianoRollCanvasProps {
  /** Lane size in CSS px (from the lane's ResizeObserver). */
  width: number;
  height: number;
  /** The keys' part of the lane, from its left edge (≤ `width`): where notes,
   *  pitch rules and labels lay out. The bar rules run the whole `width`. */
  notesWidth: number;
  /** Cursor-invariant note geometry (authored space; see geometry.ts). */
  visuals: NoteVisual[];
  bars: BarMarker[];
  pitchLines: readonly PitchGuide[];
  /** Beat-domain notes for the onset tracker (see scene.ts bridge note). */
  scoreNotes: Note[];
  showLabels: boolean;
  tempoScale: number;
  /** Vertical zoom (1 = base). Pushed to the scene as one rescale. */
  spread: number;
  /** How the roll is drawn (see the look plugin). Pushed to the scene as one
   *  palette fan-out — never a rebuild. */
  look: SonataLook;
  /** How the grid is drawn, over any look. */
  gridStyle: GridStyle;
  /** Where the roll is scrolled to; applied to the scene while it lives. */
  scroll: ScrollFeed;
  /**
   * What else draws into the live scene (the FX), rendered only while it is
   * up. The app rides along because the FX context needs its renderer
   * (texture generation) — see fx-context.ts.
   */
  children: (pixi: LivePixi) => ReactNode;
  /** True once the scene is up (the notes are drawn), false on teardown. */
  onReadyChange: (ready: boolean) => void;
  /**
   * Fired when the GPU context/device is lost AFTER a successful init (a sleep/
   * wake, GPU-process reset, or driver hiccup on a long-lived tab). Pixi v8 does
   * not recover from a spontaneous loss on its own — the WebGPU device system
   * never subscribes to `device.lost`, and the WebGL system only auto-restores a
   * loss it forced — so the canvas would go permanently blank (the DOM overlays
   * keep rendering, hence "notes don't show"). The parent responds by remounting
   * this component (a fresh `key`), which tears the dead app down and rebuilds a
   * working one from the current props.
   */
  onContextLost: () => void;
  /**
   * Fired instead of `onReadyChange(true)` when the browser offers neither WebGPU nor
   * WebGL (e.g. Chrome turned hardware acceleration off after GPU-process
   * crashes). No Pixi app is created: Pixi's last-resort 2D canvas renderer can
   * draw the note LETTERS but not the notes themselves (their mesh is a GPU
   * shader), so it is never a valid backend here — the parent renders a
   * "GPU unavailable" state instead of a roll with labels and no notes.
   */
  onGpuUnavailable: () => void;
}

/** The live scene + app pair, handed to `children` only while both are up. */
export interface LivePixi {
  scene: PianoRollScene;
  app: Application;
}

/** Every init option but the backend, which {@link initGpuApp} picks. */
const APP_OPTIONS = {
  // Render on demand: the ticker starts stopped; the scene's scheduler runs it
  // only while something changes (render-scheduler.ts).
  autoStart: false,
  backgroundAlpha: 0,
  antialias: true,
  autoDensity: true,
  // Round every sprite/text quad to the device-pixel grid in the vertex
  // shader, so a label at a fractional authored offset is drawn 1:1 from its
  // glyph atlas instead of bilinear-resampled (blurry). The note mesh is an
  // analytic SDF and is unaffected.
  roundPixels: true,
  // Accept a software WebGL context as a last resort: on a machine with no
  // WebGPU and no hardware WebGL, a slow canvas WITH notes beats Pixi's
  // default of bailing out (failIfMajorPerformanceCaveat = true) and falling
  // to the GPU-unavailable state.
  failIfMajorPerformanceCaveat: false,
  eventFeatures: {
    move: false,
    globalMove: false,
    click: false,
    wheel: false,
  },
} as const;

/** An initialized Pixi app, and the WebGPU device it draws with when it is on
 *  WebGPU: ours to destroy, since Pixi doesn't destroy a device it was given. */
interface GpuApp {
  app: Application;
  device: GPUDevice | null;
}

/**
 * A WebGPU adapter and device, asked for ONCE (requestWebGpuDevice), or
 * `unavailable` when the browser gives none — handed to Pixi's WebGPU renderer
 * instead of letting its init ask again.
 *
 * Pixi's WebGPU probe (isWebGPUSupported) asks for an adapter once per page and
 * caches the yes, while the renderer's init asked for a NEW adapter: after a
 * GPU-process crash or device loss (our remount after a loss is exactly that),
 * the browser answers that second ask with none, and auto-detect, committed to
 * WebGPU on the cached yes, threw "No GPU adapter was returned" instead of
 * falling back (report-1796755667-nwfnvx). It threw half-way through the
 * renderer's init, leaving a renderer whose frame callback runs on Pixi's
 * shared ticker for the rest of the page. Asking here first, the WebGPU
 * renderer is built only around a device we already hold; no adapter or no
 * device is the browser's answer, not our bug: logged, then WebGL.
 *
 * The features and limits are the ones Pixi's own init asks for
 * (GpuDeviceSystem._createDeviceAndAdaptor), so the renderer sees the device it
 * would have made.
 */
type WebGpuRequest =
  | { kind: "ready"; adapter: GPUAdapter; device: GPUDevice }
  /** The browser gave no adapter, or its adapter gave no device. */
  | { kind: "unavailable"; reason: string };

async function requestWebGpuDevice(): Promise<WebGpuRequest> {
  if (!("gpu" in navigator))
    return { kind: "unavailable", reason: "no WebGPU in this browser" };
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) return { kind: "unavailable", reason: "no adapter" };
  const requiredFeatures = (
    [
      "texture-compression-bc",
      "texture-compression-astc",
      "texture-compression-etc2",
      "indirect-first-instance",
      "bgra8unorm-storage",
      "texture-formats-tier1",
    ] as const
  ).filter((feature) => adapter.features.has(feature));
  try {
    const device = await adapter.requestDevice({
      requiredFeatures,
      requiredLimits: {
        maxSampledTexturesPerShaderStage:
          adapter.limits.maxSampledTexturesPerShaderStage,
        maxSamplersPerShaderStage: adapter.limits.maxSamplersPerShaderStage,
        minUniformBufferOffsetAlignment:
          adapter.limits.minUniformBufferOffsetAlignment,
      },
    });
    return { kind: "ready", adapter, device };
  } catch (err) {
    // An OperationError (a DOMException) is the browser's answer: this
    // adapter can't give a device (consumed, lost). A TypeError would be our
    // features or limits — a bug, thrown.
    if (!(err instanceof DOMException)) throw err;
    return { kind: "unavailable", reason: `no device (${err.message})` };
  }
}

/**
 * An initialized Pixi app on a GPU backend — WebGPU, else WebGL — or null when
 * the browser offers neither. Never Pixi's 2D canvas renderer, which draws the
 * note letters but not the notes (their mesh is a GPU shader). Each backend is
 * its own init: one auto-detect over ["webgpu", "webgl"] can't fall back once
 * WebGPU's init fails (see requestWebGpuDevice). A WebGL init that fails after
 * its probe said yes throws (loud).
 */
async function initGpuApp(resolution: number): Promise<GpuApp | null> {
  // Pixi's auto-detect re-checks this cached probe before building the WebGPU
  // renderer, so a no here must skip WebGPU too.
  if (await isWebGPUSupported()) {
    const gpu = await requestWebGpuDevice();
    if (gpu.kind === "ready") {
      const app = new Application();
      await app.init({
        ...APP_OPTIONS,
        resolution,
        preference: ["webgpu"],
        webgpu: { gpu: { adapter: gpu.adapter, device: gpu.device } },
      });
      return { app, device: gpu.device };
    }
    console.info(`[piano-roll] WebGPU: ${gpu.reason}, using WebGL`);
    clientLog("piano-roll", `pixi backend: webgpu gave ${gpu.reason}`);
  }
  // Pixi caches this probe per page; init below sees the same answer.
  if (!isWebGLSupported(false)) return null;
  const app = new Application();
  await app.init({ ...APP_OPTIONS, resolution, preference: ["webgl"] });
  return { app, device: null };
}

/**
 * Watch a live Pixi app for a spontaneous GPU context/device loss and invoke
 * `onLost` exactly once. Both backends are covered:
 *  - WebGL — the canvas fires `webglcontextlost`; we `preventDefault()` (so the
 *    browser keeps the canvas around) and rebuild rather than hoping for an
 *    auto-restore Pixi only performs for losses it forced itself.
 *  - WebGPU — the device exposes a `lost` promise Pixi doesn't listen to for a
 *    device it was given (ours, see requestWebGpuDevice); a `reason` of
 *    `"destroyed"` is our own teardown (`device.destroy()`) and is
 *    ignored, anything else is a real loss.
 * Returns a detach function for the WebGL listener (the WebGPU promise can't be
 * un-awaited, so the guard below de-dupes and the disposed flag drops late ones).
 */
function watchContextLoss(
  app: Application,
  scene: PianoRollScene,
  onLost: () => void,
): () => void {
  let fired = false;
  const fire = (): void => {
    if (fired) return;
    fired = true;
    // Halt the scene's scheduler before anything else: rendering a frame against the dead
    // context throws inside Pixi's render loop (it would keep firing until React
    // unmounts us). Halting it makes the rebuild clean.
    scene.halt();
    onLost();
  };

  const canvas = app.canvas;
  const onGlLost = (e: Event): void => {
    e.preventDefault();
    fire();
  };
  canvas.addEventListener("webglcontextlost", onGlLost);

  // WebGPU device-loss: `renderer.gpu` holds `{ adapter, device }` on the WebGPU
  // backend and is undefined on WebGL — the optional chain guards both.
  const device = (
    app.renderer as {
      gpu?: { device?: { lost?: Promise<{ reason: string }> } };
    }
  ).gpu?.device;
  if (device?.lost) {
    void device.lost.then((info) => {
      if (info.reason !== "destroyed") fire();
    });
  }

  return () => canvas.removeEventListener("webglcontextlost", onGlLost);
}

export function PianoRollCanvas(props: PianoRollCanvasProps) {
  const {
    width,
    height,
    notesWidth,
    visuals,
    bars,
    pitchLines,
    scoreNotes,
    showLabels,
    tempoScale,
    spread,
    look,
    gridStyle,
    scroll,
    children,
  } = props;

  const hostRef = useRef<HTMLDivElement | null>(null);
  // The scene lives in STATE (not just a ref) so the prop-forwarding effects
  // below re-fire once init settles and push the then-current props.
  const [pixi, setPixi] = useState<LivePixi | null>(null);
  const scene = pixi?.scene ?? null;
  // Latest callbacks without retriggering the init effect.
  const onReadyChangeRef = useLatestRef(props.onReadyChange);
  const onContextLostRef = useLatestRef(props.onContextLost);
  const onGpuUnavailableRef = useLatestRef(props.onGpuUnavailable);

  useEffect(() => {
    let disposed = false;
    let liveScene: PianoRollScene | null = null;
    let detachLoss = (): void => {};
    // Resolves to the initialized app, or null when there is no GPU backend
    // (no app to tear down then).
    const ready = (async (): Promise<GpuApp | null> => {
      const gpuApp = await initGpuApp(window.devicePixelRatio);
      if (!gpuApp) {
        if (!disposed) {
          clientLog("piano-roll", "pixi backend: none (gpu unavailable)");
          onGpuUnavailableRef.current();
        }
        return null;
      }
      const { app } = gpuApp;
      // The label atlas is baked once from the note-name face — wait for it.
      await loadLabelFonts();
      if (disposed) return gpuApp;
      const host = hostRef.current;
      if (!host) {
        throw new Error(
          "PianoRollCanvas: host div vanished before init settled",
        );
      }
      // Backend visibility: headless e2e exercises the WebGL fallback, real
      // Chrome should pick WebGPU — log which one actually initialized.
      console.info(`[piano-roll] pixi backend: ${app.renderer.name}`);
      clientLog("piano-roll", `pixi backend: ${app.renderer.name}`);
      app.canvas.style.pointerEvents = "none";
      host.appendChild(app.canvas);
      liveScene = createPianoRollScene(app, host);
      setPixi({ scene: liveScene, app });
      onReadyChangeRef.current(true);
      // Self-heal a spontaneous GPU loss: Pixi won't, so we ask the parent to
      // remount us and rebuild the app from the current props.
      detachLoss = watchContextLoss(app, liveScene, () => {
        clientLog("piano-roll", "gpu context lost — reinitializing canvas");
        onContextLostRef.current();
      });
      return gpuApp;
    })();
    return () => {
      disposed = true;
      detachLoss();
      // Signal false only if WE published a scene: a StrictMode-killed first
      // instance never published (disposed flag), and its cleanup must not
      // clobber the second instance's ready state. Signalled now, in the
      // commit; the scroll subscription and `children` are already gone.
      if (liveScene) {
        // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional latest-value read at teardown: onReadyChangeRef (a useLatestRef) must signal the CURRENT parent callback that the scene is gone, not one snapshotted at mount.
        onReadyChangeRef.current(false);
      }
      // Drop our own handle too, so an effect re-run on this same instance
      // (Fast Refresh, an <Activity> hide/show) finds no scene to drive.
      setPixi(null);
      // Destroy only after init settles — tearing down mid-init crashes Pixi.
      void ready.then((gpuApp) => {
        if (!gpuApp) return;
        liveScene?.destroy();
        gpuApp.app.destroy(true, { children: true });
        gpuApp.device?.destroy();
      });
    };
    // Mount-once: the app lifecycle owns init/teardown. The callbacks are read
    // off their stable useLatestRef handles, so they never re-run this effect.
  }, []);

  // Each concern is its own effect so a change touches exactly one scene call.
  // Declaration order matters on the first scene-ready pass: size before score
  // (label layout needs the lane size) before the scroll subscription.
  useLayoutEffect(() => {
    if (!scene || width <= 0 || notesWidth <= 0 || height <= 0) return;
    // Re-read DPR every resize: a window move across monitors changes it
    // without any React prop changing size.
    scene.resize(width, notesWidth, height, window.devicePixelRatio);
  }, [scene, width, notesWidth, height]);

  // The look. After resize so the grid's screen-space rules redraw at the real
  // lane size; before the score, whose layers then paint with the stored ink.
  useLayoutEffect(() => {
    if (!scene) return;
    scene.setLook(look);
  }, [scene, look]);

  useLayoutEffect(() => {
    if (!scene) return;
    scene.setGridStyle(gridStyle);
  }, [scene, gridStyle]);

  useLayoutEffect(() => {
    if (!scene) return;
    scene.setScore({
      notes: visuals,
      bars,
      pitchLines,
      scoreNotes,
      tempoScale,
    });
  }, [scene, visuals, bars, pitchLines, scoreNotes, tempoScale]);

  useLayoutEffect(() => {
    if (!scene) return;
    scene.setShowLabels(showLabels);
  }, [scene, showLabels]);

  // Vertical zoom. Runs after resize (which seeds the lane size the rescale
  // reads); the scene re-glues its own scroll.
  useLayoutEffect(() => {
    if (!scene) return;
    scene.setSpread(spread);
  }, [scene, spread]);

  // The scroll, applied imperatively from the parent's feed: a playback frame
  // never re-renders this component. Applied once as the scene comes up (a
  // paused roll lands right), then on every push; a seek re-anchors the onset
  // tracker (`reset()` defers it to the setScroll just after). Last of the
  // scene effects so size and score are in place. Its cleanup runs in the
  // commit that unmounts the canvas, before the deferred destroy above — no
  // push can reach a destroyed scene.
  useLayoutEffect(() => {
    if (!scene) return;
    const apply = (seek: boolean): void => {
      if (seek) scene.reset();
      const { authoredSec, beat } = scroll.read();
      scene.setScroll(authoredSec, beat);
    };
    apply(false);
    return scroll.subscribe(apply);
  }, [scene, scroll]);

  // The region's scheme flips the token values behind the track colours.
  const scheme = useColorScheme();
  const resolvedScheme = useRef(scheme);
  useEffect(() => {
    if (!scene || resolvedScheme.current === scheme) return;
    resolvedScheme.current = scheme;
    scene.refreshColors();
  }, [scene, scheme]);

  return (
    <>
      {/* Pixi canvas host: the full-bleed inert layer the appended <canvas>
          fills. The lane bg shows through (the canvas is transparent). */}
      <Layer ref={hostRef} decorative />
      {pixi ? children(pixi) : null}
    </>
  );
}
