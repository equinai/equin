import { useEffect, useId, useMemo, useState, type ReactElement } from "react";
import { geoPath } from "d3-geo";
import {
  createPanZoom,
  wheelZoomFactor,
} from "@plugins/primitives/plugins/dom/plugins/gestures/core";
import { isFingerPointer } from "@plugins/primitives/plugins/dom/plugins/input-mode/web";
import { useLatestRef } from "@plugins/primitives/plugins/latest-ref/web";
import {
  EARTH_KM,
  placeAt,
  projectionOf,
  type AtlasCamera,
  type BoxSize,
} from "../internal/camera";
import { anchorAt, nameY } from "../internal/labels";
import {
  allLands,
  COUNTRIES,
  countryAt,
  inView,
  levelAt,
  type Land,
} from "../internal/world";
import { MapName } from "./map-name";

/** Where the pointer is on a view, px from its top left. */
export interface AtlasPointer {
  readonly x: number;
  readonly y: number;
}

/** A country clicked, and where: [longitude, latitude]. */
export interface PickedPlace {
  readonly country: number;
  readonly at: readonly [number, number];
}

export interface AtlasViewProps {
  readonly camera: AtlasCamera;
  readonly size: BoxSize;
  /** The highlighted country's index. */
  readonly shown: number;
  /** The country clicked: outlined, and named by its own label. */
  readonly picked: number | null;
  /** The whole globe, its edge drawn. */
  readonly round?: boolean;
  readonly pointer: AtlasPointer | null;
  readonly onPointer: (pointer: AtlasPointer | null) => void;
  /** Clicked or tapped: a country and the place on it, or the sea (null). */
  readonly onPick: (picked: PickedPlace | null) => void;
  /** Dragged by (dx, dy) px since the view was at `from`. */
  readonly onDrag: (from: AtlasCamera, dx: number, dy: number) => void;
  /** Made `factor` times nearer than `from`, about (x, y). Absent: no zoom. */
  readonly onZoom?: (
    from: AtlasCamera,
    factor: number,
    x: number,
    y: number,
  ) => void;
}

/** One picture of the globe: its land, borders, the shown country, the one pointed at. */
export function AtlasView(props: AtlasViewProps): ReactElement {
  const { camera, size, shown, picked, round = false, pointer } = props;
  const [svg, setSvg] = useState<SVGSVGElement | null>(null);
  useViewGestures(svg, props);
  const clip = useId();
  const drawn = useMemo(() => draw(camera, size, shown), [camera, size, shown]);
  const pointed = pointer === null ? null : countryUnder(pointer, camera, size);
  const lit = useMemo(
    () =>
      pointed === null || pointed === shown
        ? null
        : countryPath(pointed, camera, size),
    [pointed, shown, camera, size],
  );
  const outlined = useMemo(
    () => (picked === null ? null : countryPath(picked, camera, size)),
    [picked, camera, size],
  );
  return (
    <>
      <svg
        ref={setSvg}
        className="world-atlas-view"
        data-zooms={props.onZoom === undefined ? undefined : ""}
        width={size.width}
        height={size.height}
        aria-hidden
      >
        <clipPath id={clip}>
          <rect width={size.width} height={size.height} rx={round ? 0 : 6} />
        </clipPath>
        <g clipPath={`url(#${clip})`}>
          {/* The sea: what a drag that starts off land holds. */}
          {round ? (
            <circle
              className="wa-sea"
              cx={size.width / 2}
              cy={size.height / 2}
              r={size.width / 2}
            />
          ) : (
            <rect className="wa-sea" width={size.width} height={size.height} />
          )}
          <path className="wa-land" d={drawn.land} />
          <path className="wa-specks" d={drawn.specks} />
          {lit !== null ? <path className="wa-lit" d={lit} /> : null}
          <path className="wa-borders" d={drawn.borders} />
          <path className="wa-shown" d={drawn.shown} />
          {outlined !== null ? (
            <path className="wa-picked" d={outlined} />
          ) : null}
          {drawn.ring !== null ? (
            <circle
              className="wa-ring"
              cx={drawn.ring.x}
              cy={drawn.ring.y}
              r={drawn.ring.r}
            />
          ) : null}
          {drawn.horizon === null ? null : (
            <circle
              className="wa-edge"
              cx={size.width / 2}
              cy={size.height / 2}
              r={drawn.horizon}
            />
          )}
        </g>
        {round ? null : (
          <rect
            className="wa-edge"
            x={0.5}
            y={0.5}
            width={size.width - 1}
            height={size.height - 1}
            rx={6}
          />
        )}
      </svg>
      {pointer !== null && pointed !== null && pointed !== picked ? (
        <MapName
          name={COUNTRIES[pointed]!.name}
          x={pointer.x}
          y={nameY(pointer.y)}
          // The globe sits in the map's left corner: its names run to the right.
          anchor={round ? "start" : anchorAt(pointer.x, size.width)}
        />
      ) : null}
    </>
  );
}

/** The country at a point of a view, or null (the sea, off the globe). */
function countryUnder(
  { x, y }: AtlasPointer,
  camera: AtlasCamera,
  size: BoxSize,
): number | null {
  const at = placeAt(camera, x - size.width / 2, y - size.height / 2);
  return at === null ? null : countryAt(at, camera.kmPerPx);
}

/** Drag, wheel, pinch, hover and tap on a view, as calls of its props. */
function useViewGestures(svg: SVGSVGElement | null, props: AtlasViewProps) {
  const latest = useLatestRef(props);
  useEffect(() => {
    if (svg === null) return;
    const point = (e: { clientX: number; clientY: number }): AtlasPointer => {
      const box = svg.getBoundingClientRect();
      return { x: e.clientX - box.left, y: e.clientY - box.top };
    };
    let from = latest.current.camera;
    let held = false;
    const gestures = createPanZoom({
      onTap(tap) {
        const { camera, size, onPick } = latest.current;
        const { x, y } = point({ clientX: tap.x, clientY: tap.y });
        const at = placeAt(camera, x - size.width / 2, y - size.height / 2);
        const country = at === null ? null : countryAt(at, camera.kmPerPx);
        onPick(at === null || country === null ? null : { country, at });
      },
      onPanStart() {
        from = latest.current.camera;
        held = true;
        svg.dataset.dragging = "";
        latest.current.onPointer(null);
      },
      onPan: (dx, dy) => latest.current.onDrag(from, dx, dy),
      onPanEnd() {
        held = false;
        delete svg.dataset.dragging;
      },
      onPinchStart() {
        from = latest.current.camera;
        held = true;
        latest.current.onPointer(null);
      },
      onPinch(ratio, mid) {
        const { x, y } = point({ clientX: mid.x, clientY: mid.y });
        latest.current.onZoom?.(from, ratio, x, y);
      },
      onPinchEnd() {
        held = false;
      },
    });
    const down = (e: PointerEvent) => {
      if (e.button !== 0) return;
      svg.setPointerCapture(e.pointerId);
      gestures.down(e);
    };
    const move = (e: PointerEvent) => {
      gestures.move(e);
      // A finger has no hover: a tap labels the country.
      if (!held && !isFingerPointer(e.pointerType))
        latest.current.onPointer(point(e));
    };
    const up = (e: PointerEvent) => gestures.up(e);
    const cancel = (e: PointerEvent) => gestures.cancel(e);
    const leave = (e: PointerEvent) => {
      if (!isFingerPointer(e.pointerType)) latest.current.onPointer(null);
    };
    const wheel = (e: WheelEvent) => {
      const { onZoom, camera } = latest.current;
      if (onZoom === undefined) return;
      // The wheel is the map's here, not the page's.
      e.preventDefault();
      const { x, y } = point(e);
      onZoom(camera, wheelZoomFactor(e), x, y);
    };
    svg.addEventListener("pointerdown", down);
    svg.addEventListener("pointermove", move);
    svg.addEventListener("pointerup", up);
    svg.addEventListener("pointercancel", cancel);
    svg.addEventListener("pointerleave", leave);
    svg.addEventListener("wheel", wheel, { passive: false });
    return () => {
      svg.removeEventListener("pointerdown", down);
      svg.removeEventListener("pointermove", move);
      svg.removeEventListener("pointerup", up);
      svg.removeEventListener("pointercancel", cancel);
      svg.removeEventListener("pointerleave", leave);
      svg.removeEventListener("wheel", wheel);
    };
  }, [svg, latest]);
}

interface Drawn {
  readonly land: string;
  readonly borders: string;
  readonly shown: string;
  /** A dot for each country too small to see. */
  readonly specks: string;
  /** Around the shown country when it is hard to find. */
  readonly ring: { x: number; y: number; r: number } | null;
  /** The globe's radius when its edge is in view. */
  readonly horizon: number | null;
}

/** A landmass under this many px across is drawn as a dot. */
const SPECK_PX = 2.5;

const dot = ([x, y]: [number, number], r: number) =>
  `M${(x - r).toFixed(1)} ${y.toFixed(1)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;

function draw(camera: AtlasCamera, size: BoxSize, shown: number): Drawn {
  const projection = projectionOf(camera, size);
  const path = geoPath(projection).digits(1);
  const level = levelAt(camera.kmPerPx);
  const pxAcross = (land: Land) =>
    (2 * land.radius * EARTH_KM) / camera.kmPerPx;
  const visible = level.lands.filter((l) => inView(l, camera, size));
  const shapes = (lands: readonly Land[]) =>
    path({
      type: "GeometryCollection",
      geometries: lands.map((l) => l.geometry),
    }) ?? "";

  let shownPath = shapes(visible.filter((l) => l.country === shown));
  let specks = "";
  const biggest = new Map<number, Land>();
  for (const land of allLands()) {
    if (land.country === shown) {
      if (pxAcross(land) < SPECK_PX && inView(land, camera, size)) {
        const at = projection(land.middle);
        if (at !== null) shownPath += dot(at, 1.5);
      }
      continue;
    }
    const b = biggest.get(land.country);
    if (b === undefined || land.radius > b.radius)
      biggest.set(land.country, land);
  }
  for (const land of biggest.values()) {
    if (pxAcross(land) >= SPECK_PX || !inView(land, camera, size)) continue;
    const at = projection(land.middle);
    if (at !== null) specks += dot(at, 1);
  }

  const c = COUNTRIES[shown]!;
  const across = (2 * Math.max(c.halfWidthKm, c.halfHeightKm)) / camera.kmPerPx;
  const areaPx = c.areaKm2 / camera.kmPerPx ** 2;
  const middle =
    across < 16 || areaPx < 30
      ? inView({ middle: [...c.centre], radius: 0 }, camera, size)
        ? projection([...c.centre])
        : null
      : null;
  const horizon = EARTH_KM / camera.kmPerPx;
  return {
    land: shapes(visible.filter((l) => l.country !== shown)),
    borders:
      path({
        type: "GeometryCollection",
        geometries: level.borders
          .filter((b) => inView(b, camera, size))
          .map((b) => b.geometry),
      }) ?? "",
    shown: shownPath,
    specks,
    ring:
      middle === null
        ? null
        : {
            x: middle[0],
            y: middle[1],
            r: Math.min(60, Math.max(7, across / 2 + 5)),
          },
    horizon: horizon < Math.hypot(size.width, size.height) / 2 ? horizon : null,
  };
}

/** One country's outline, and a dot where it is too small for one. */
function countryPath(
  country: number,
  camera: AtlasCamera,
  size: BoxSize,
): string {
  const projection = projectionOf(camera, size);
  const path = geoPath(projection).digits(1);
  const lands = levelAt(camera.kmPerPx).lands.filter(
    (l) => l.country === country && inView(l, camera, size),
  );
  let d =
    path({
      type: "GeometryCollection",
      geometries: lands.map((l) => l.geometry),
    }) ?? "";
  for (const land of allLands())
    if (
      land.country === country &&
      (2 * land.radius * EARTH_KM) / camera.kmPerPx < SPECK_PX &&
      inView(land, camera, size)
    ) {
      const at = projection(land.middle);
      if (at !== null) d += dot(at, 1.5);
    }
  return d;
}
