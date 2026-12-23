import { geoOrthographic, geoRotation, type GeoProjection } from "d3-geo";

export const EARTH_KM = 6371;

/** Where the close-up looks: a point of the globe, north up, and how near. */
export interface AtlasCamera {
  /** [longitude, latitude] */
  readonly centre: readonly [number, number];
  readonly kmPerPx: number;
}

export interface BoxSize {
  readonly width: number;
  readonly height: number;
}

/** As near as the shapes stay true to the coast. */
export const NEAREST_KM_PER_PX = 0.15;
/** Neither pole tips over the edge: north stays up. */
const LATITUDE_MAX = 88;

const clamp = (v: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, v));
const wrap = (lon: number) => ((((lon + 180) % 360) + 360) % 360) - 180;

/** The zoom that shows the whole globe in `size`, a margin around it. */
export function farthestKmPerPx({ width, height }: BoxSize): number {
  return EARTH_KM / (Math.min(width, height) / 2 - 4);
}

/** A camera within the zoom range and north up. */
export function boundCamera(camera: AtlasCamera, size: BoxSize): AtlasCamera {
  return {
    centre: [
      wrap(camera.centre[0]),
      clamp(camera.centre[1], -LATITUDE_MAX, LATITUDE_MAX),
    ],
    kmPerPx: clamp(camera.kmPerPx, NEAREST_KM_PER_PX, farthestKmPerPx(size)),
  };
}

/** The globe seen from above the camera's centre, at its zoom. */
export function projectionOf(
  camera: AtlasCamera,
  { width, height }: BoxSize,
): GeoProjection {
  return geoOrthographic()
    .rotate([-camera.centre[0], -camera.centre[1]])
    .scale(EARTH_KM / camera.kmPerPx)
    .translate([width / 2, height / 2])
    .clipAngle(90)
    .clipExtent([
      [-2, -2],
      [width + 2, height + 2],
    ])
    .precision(0);
}

/** The place at (dx, dy) px from the middle, or null when that is off the globe. */
export function placeAt(
  camera: AtlasCamera,
  dx: number,
  dy: number,
): [number, number] | null {
  const x = (dx * camera.kmPerPx) / EARTH_KM;
  const y = (-dy * camera.kmPerPx) / EARTH_KM;
  const d = Math.hypot(x, y);
  if (d >= 1) return null;
  const lon = (Math.atan2(x, Math.sqrt(1 - d * d)) * 180) / Math.PI;
  const lat = (Math.asin(y) * 180) / Math.PI;
  return geoRotation([-camera.centre[0], -camera.centre[1]]).invert([lon, lat]);
}

/**
 * The camera after the globe is dragged by (dx, dy) px: turned as far as the
 * surface under the middle moved.
 */
export function dragCamera(
  camera: AtlasCamera,
  dx: number,
  dy: number,
  size: BoxSize,
): AtlasCamera {
  const degrees = ((camera.kmPerPx / EARTH_KM) * 180) / Math.PI;
  const [lon, lat] = camera.centre;
  // Near a pole a degree of longitude is short; bounded, or it would spin.
  const across = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  return boundCamera(
    { ...camera, centre: [lon - (dx * degrees) / across, lat + dy * degrees] },
    size,
  );
}

/**
 * The camera after zooming to `kmPerPx` with the place at (dx, dy) px from
 * the middle kept under it (about the middle when that is off the globe).
 */
export function zoomCamera(
  camera: AtlasCamera,
  kmPerPx: number,
  dx: number,
  dy: number,
  size: BoxSize,
): AtlasCamera {
  let next = boundCamera({ ...camera, kmPerPx }, size);
  const kept = placeAt(camera, dx, dy);
  if (kept === null) return next;
  // Turning the globe by what the pointer's place is off by leaves a smaller
  // error each time (a sphere's degrees are not a plane's): four are under a pixel.
  for (let i = 0; i < 4; i++) {
    const now = placeAt(next, dx, dy);
    if (now === null) return next;
    next = boundCamera(
      {
        ...next,
        centre: [
          next.centre[0] + wrap(kept[0] - now[0]),
          next.centre[1] + kept[1] - now[1],
        ],
      },
      size,
    );
  }
  return next;
}
