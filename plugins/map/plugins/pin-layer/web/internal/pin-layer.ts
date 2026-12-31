import type {
  LatLng,
  MapMark,
  MapMarkText,
  MapTileScheme,
} from "@plugins/map/core";
import {
  MAP_LABEL_HALO_PX,
  MAP_LABEL_PAINT,
  type MapTextStyle,
} from "@plugins/map/web";
import {
  hitTest,
  placeNames,
  reachableAtCentres,
  type HitBox,
  type NameCandidate,
} from "../../core";
import type { PinPainter } from "./painter";
import { SpriteCache } from "./sprites";

/** One mark the layer holds: a pin or a cluster, placed on its point. */
export interface SceneItem {
  /** The planned item's id (`PlannedItem.id`). */
  id: string;
  position: LatLng;
  mark: MapMark;
  z: number;
  /** Texts beyond the mark's own (a spot's count). */
  texts: readonly MapMarkText[];
  /**
   * The pin's name, drawn beside the mark at rest only where it covers no
   * other name and no other pin (`placeNames`, most important pin first) —
   * so names never bury the map. Ignored when the mark draws a `beside` text
   * of its own.
   */
  name?: string;
  /**
   * Drawn in the DOM right now (hovered, active): left off the surface, but
   * still hit — so the pointer resting on a lifted pin keeps it lifted.
   */
  lifted: boolean;
}

interface SurfacePoint {
  x: number;
  y: number;
}

/**
 * Four places, no three on a line (in Mercator either): where a projection
 * puts them fixes where it puts everything else, pan, zoom, heading and tilt
 * included.
 */
const REFERENCES: readonly LatLng[] = [
  { lat: 0, lng: 0 },
  { lat: 0, lng: 60 },
  { lat: 50, lng: 10 },
  { lat: -40, lng: 45 },
];

/** Where the map stands, as the projection itself answers it. */
function viewOf(project: LayerFrame["project"]): readonly SurfacePoint[] {
  return REFERENCES.map(project);
}

function sameView(
  a: readonly SurfacePoint[],
  b: readonly SurfacePoint[],
): boolean {
  return (
    a.length === b.length &&
    a.every((p, i) => p.x === b[i]?.x && p.y === b[i]?.y)
  );
}

/** What one frame needs from the renderer hosting the layer. */
export interface LayerFrame {
  /** The surface's size, CSS px. */
  width: number;
  height: number;
  dpr: number;
  /**
   * A point on the surface, CSS px from its top-left — the only thing a
   * renderer says about where its map stands. Whether the map moved since the
   * last frame is read from its answers (`viewOf`), never told beside it: a
   * second description of the camera can disagree with the one drawn (Google's
   * `getCenter()` is already the destination while a thrown map still glides).
   */
  project: (position: LatLng) => SurfacePoint;
  tiles: MapTileScheme;
  text: MapTextStyle;
}

interface Placed {
  item: SceneItem;
  box: HitBox;
}

/** An item drawn in the last frame (`PinLayer.onScreen`). */
export interface OnScreenItem {
  item: SceneItem;
  box: HitBox;
  /** A press at the box's middle lands on this item. */
  reachable: boolean;
}

/**
 * Every pin at rest, drawn from its mark on one surface: the scene is data
 * (`setScene`), a frame is a projection (`render`) — so a zoom or pan frame
 * costs one sprite draw per pin on screen and no layout at all. Hit testing
 * answers from the boxes of the last frame.
 *
 * A new scene is held back until every sprite it draws is rasterized, then
 * swapped in whole — pins never appear one by one; the previous scene stays
 * on screen meanwhile.
 */
export class PinLayer {
  private readonly sprites = new SpriteCache();
  private scene: readonly SceneItem[] = [];
  private placed: Placed[] = [];
  /** A name's measured box per font: names are measured once, not per frame. */
  private readonly nameSizes = new Map<
    string,
    { width: number; height: number }
  >();
  private latest = 0;
  private disposed = false;
  /** What the last frame drawn was drawn from (`render` skips its repeat). */
  private drawn: {
    scene: readonly SceneItem[];
    view: readonly SurfacePoint[];
    width: number;
    height: number;
    dpr: number;
    tiles: MapTileScheme;
    text: MapTextStyle;
  } | null = null;
  /** Each position's point under one view. */
  private projected: {
    view: readonly SurfacePoint[];
    at: Map<LatLng, SurfacePoint>;
  } = { view: [], at: new Map() };
  /** `onScreen()`'s answer for the frame it was worked out for. */
  private listed: {
    of: readonly Placed[];
    items: readonly OnScreenItem[];
  } | null = null;

  constructor(
    private readonly painter: PinPainter,
    /** Something changed the next frame would show: render again. */
    private readonly invalidate: () => void,
    /** A sprite could not be made — the caller rethrows it where it can be seen. */
    private readonly fail: (err: unknown) => void,
  ) {}

  setScene(items: readonly SceneItem[], dpr: number): void {
    const generation = ++this.latest;
    const missing = items.filter(
      (i) => this.sprites.get(i.mark, dpr) === undefined,
    );
    if (missing.length === 0) {
      this.scene = items;
      this.invalidate();
      return;
    }
    Promise.all(missing.map((i) => this.sprites.load(i.mark, dpr))).then(
      () => {
        if (this.disposed || generation !== this.latest) return;
        this.scene = items;
        this.invalidate();
      },
      (err: unknown) => {
        if (!this.disposed) this.fail(err);
      },
    );
  }

  render(frame: LayerFrame): void {
    const { width, height, dpr } = frame;
    const view = viewOf(frame.project);
    const drawn = this.drawn;
    if (
      drawn !== null &&
      drawn.scene === this.scene &&
      sameView(drawn.view, view) &&
      drawn.width === width &&
      drawn.height === height &&
      drawn.dpr === dpr &&
      drawn.tiles === frame.tiles &&
      drawn.text === frame.text
    ) {
      // The same frame again (a renderer redrawing every overlay because
      // another one was added — a hovered pin lifted into the DOM): what is
      // on the surface is already it.
      return;
    }
    // Recorded once the frame is drawn (below): a frame that throws midway
    // is drawn again — and throws again — on its next ask.
    this.drawn = null;
    if (!sameView(this.projected.view, view))
      this.projected = { view, at: new Map() };
    const projected = this.projected.at;
    this.painter.begin(width, height, dpr);
    const placed: Placed[] = [];
    for (const item of this.scene) {
      // A pin keeps its position object across scenes: a hover's new scene
      // projects nothing again (a vector map's projection is ~10 µs a point,
      // several hundred points per frame).
      let at = projected.get(item.position);
      if (at === undefined) {
        at = frame.project(item.position);
        projected.set(item.position, at);
      }
      const { mark } = item;
      const left = at.x - mark.anchor.x;
      const top = at.y - mark.anchor.y;
      // Off screen (a label's reach of slack): nothing to draw or hit.
      if (
        left > width ||
        top > height ||
        left + mark.width + 200 < 0 ||
        top + mark.height < 0
      ) {
        continue;
      }
      placed.push({
        item,
        box: {
          id: item.id,
          left,
          top,
          width: mark.width,
          height: mark.height,
          z: item.z,
        },
      });
    }
    placed.sort((a, b) => a.item.z - b.item.z);
    const paint = MAP_LABEL_PAINT[frame.tiles];
    const fonts = { label: frame.text.font, count: frame.text.countFont };
    const named = this.namesThatFit(placed, frame.text.font);
    for (const { item, box } of placed) {
      if (item.lifted) continue;
      const bitmap = this.sprites.get(item.mark, dpr);
      // Swapped in only once rasterized, at this ratio: a ratio change waits for the next scene.
      if (bitmap === undefined) continue;
      this.painter.sprite(bitmap, box.left, box.top, box.width, box.height);
      const { mark } = item;
      const name: MapMarkText[] =
        item.name !== undefined && named.has(item.id)
          ? [{ at: "beside", text: item.name }]
          : [];
      for (const t of [...(mark.texts ?? []), ...item.texts, ...name]) {
        if (t.at === "beside") {
          this.painter.text(
            {
              at: "beside",
              text: t.text,
              x: box.left + mark.labelAt.x,
              y: box.top + mark.labelAt.centerY,
              ink: paint.ink,
              halo: paint.halo,
            },
            fonts,
          );
        } else {
          this.painter.text(
            {
              at: "center",
              text: t.text,
              x: box.left + (t.point ?? mark.anchor).x,
              y: box.top + (t.point ?? mark.anchor).y,
              color: t.color,
            },
            fonts,
          );
        }
      }
    }
    this.placed = placed;
    this.drawn = {
      scene: this.scene,
      view,
      width,
      height,
      dpr,
      tiles: frame.tiles,
      text: frame.text,
    };
  }

  /**
   * The surface lost what was drawn on it (its context was lost and
   * restored): the next frame is drawn whatever it repeats.
   */
  surfaceCleared(): void {
    this.drawn = null;
  }

  /**
   * The ids whose name is drawn this frame. A lifted pin's name takes part
   * (its DOM pin shows it while hovered or active) though it is not painted
   * here, so a name at rest never runs under it.
   */
  private namesThatFit(placed: readonly Placed[], font: string): Set<string> {
    const candidates: NameCandidate[] = [];
    for (const { item, box } of placed) {
      if (item.name === undefined) continue;
      if (item.mark.texts?.some((t) => t.at === "beside")) continue;
      const key = `${font}\n${item.name}`;
      let size = this.nameSizes.get(key);
      if (size === undefined) {
        size = this.painter.measureBeside(item.name, font);
        this.nameSizes.set(key, size);
      }
      candidates.push({
        id: item.id,
        left: box.left + item.mark.labelAt.x - MAP_LABEL_HALO_PX / 2,
        top: box.top + item.mark.labelAt.centerY - size.height / 2,
        width: size.width,
        height: size.height,
        z: item.z,
      });
    }
    if (candidates.length === 0) return new Set();
    return placeNames(
      candidates,
      placed.map((p) => p.box),
    );
  }

  /** The item a press at `(x, y)` (surface CSS px) lands on, as of the last frame. */
  hitTest(x: number, y: number): SceneItem | null {
    const hit = hitTest(
      this.placed.map((p) => p.box),
      x,
      y,
    );
    return hit === null
      ? null
      : (this.placed.find((p) => p.box === hit)?.item ?? null);
  }

  /** The box `id` was last drawn in (surface CSS px), or `null` off screen. */
  boxOf(id: string): HitBox | null {
    return this.placed.find((p) => p.item.id === id)?.box ?? null;
  }

  /**
   * Every item drawn last frame, with its box — what is on screen — and
   * whether a press at the box's middle lands on it (no item stacked over it
   * there: `hitTest` at its centre answers it). Worked out once per frame
   * drawn, for every item together (`reachableAtCentres`).
   */
  onScreen(): readonly OnScreenItem[] {
    if (this.listed?.of !== this.placed) {
      const reachable = reachableAtCentres(this.placed.map((p) => p.box));
      this.listed = {
        of: this.placed,
        items: this.placed.map(({ item, box }) => ({
          item,
          box,
          reachable: reachable.has(box),
        })),
      };
    }
    return this.listed.items;
  }

  dispose(): void {
    this.disposed = true;
    this.sprites.dispose();
  }
}
