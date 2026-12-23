import { geoCentroid, geoContains, geoDistance } from "d3-geo";
import type { MultiLineString, Polygon, Position } from "geojson";
import { feature, mesh } from "topojson-client";
import {
  EARTH_KM,
  farthestKmPerPx,
  type AtlasCamera,
  type BoxSize,
} from "./camera";
import type { WorldData, WorldLevel } from "../../shared/world-data";
import worldJson from "./world.json";

/** A shape and the circle on the globe that holds it (what a view skips it by). */
interface Shape<G> {
  readonly geometry: G;
  readonly middle: [number, number];
  /** Radians. */
  readonly radius: number;
}
/** One landmass of one country. */
export interface Land extends Shape<Polygon> {
  /** The country's index in `COUNTRIES`. */
  readonly country: number;
}
export interface Level {
  readonly lands: readonly Land[];
  readonly borders: readonly Shape<MultiLineString>[];
}

// JSON's inferred type has no tuples: the script that writes the file types it.
const data = worldJson as unknown as WorldData;
export const COUNTRIES = data.countries;

const index = new Map(COUNTRIES.map((c, i) => [c.name, i]));

/** A country's index; one the atlas does not draw is a caller's mistake. */
export function countryIndex(name: string): number {
  const i = index.get(name);
  if (i === undefined) throw new Error(`world-atlas: no country "${name}"`);
  return i;
}

function around<G>(geometry: G, points: readonly Position[]): Shape<G> {
  const middle = geoCentroid({ type: "MultiPoint", coordinates: [...points] });
  let radius = 0;
  for (const p of points)
    radius = Math.max(radius, geoDistance(middle, p as [number, number]));
  return { geometry, middle, radius };
}

function decode(level: WorldLevel): Level {
  const lands: Land[] = [];
  level.objects.countries.geometries.forEach((g, country) => {
    const shape = feature(level, g);
    if (shape.type !== "Feature" || shape.geometry.type !== "MultiPolygon")
      throw new Error("world-atlas: a country is not a MultiPolygon");
    for (const coordinates of shape.geometry.coordinates)
      lands.push({
        ...around<Polygon>({ type: "Polygon", coordinates }, coordinates[0]!),
        country,
      });
  });
  const borders = mesh(
    level,
    level.objects.countries,
    (a, b) => a !== b,
  ).coordinates.map((line) =>
    around<MultiLineString>(
      { type: "MultiLineString", coordinates: [line] },
      line,
    ),
  );
  return { lands, borders };
}

const decoded = new Map<WorldLevel, Level>();
function levelOf(level: WorldLevel): Level {
  let l = decoded.get(level);
  if (l === undefined) decoded.set(level, (l = decode(level)));
  return l;
}

/** Past this many km a pixel, the coarse shapes are as good as the fine ones. */
const COARSE_KM_PER_PX = 14;

/** The shapes to draw at a zoom. */
export function levelAt(kmPerPx: number): Level {
  return levelOf(kmPerPx > COARSE_KM_PER_PX ? data.coarse : data.fine);
}

/** Every landmass, small islands too, at whatever zoom (hover, island dots). */
export const allLands = (): readonly Land[] => levelOf(data.fine).lands;

/** Whether any of a shape can be inside the view (or this side of the globe). */
export function inView(
  shape: Pick<Shape<unknown>, "middle" | "radius">,
  camera: AtlasCamera,
  { width, height }: BoxSize,
): boolean {
  const px = Math.hypot(width, height) / 2 + 2;
  const view = Math.asin(Math.min(1, (px * camera.kmPerPx) / EARTH_KM));
  return (
    geoDistance(shape.middle, [camera.centre[0], camera.centre[1]]) <
    view + shape.radius
  );
}

/** Over open sea, a landmass this many px away is still named: islands are hard to hit. */
const NEAR_PX = 7;
/** On land, a country this small (px across)… */
const TINY_PX = 3;
/** …is named instead of the one around it only from this close to its middle. */
const ON_IT_PX = 1.25;

/**
 * The country at a place (Vatican City, not Italy, right on its dot), or the
 * one nearest to it just off the coast; null over open sea.
 */
export function countryAt(
  at: [number, number],
  kmPerPx: number,
): number | null {
  const px = kmPerPx / EARTH_KM;
  let inside: number | null = null;
  let onIt: { country: number; distance: number } | null = null;
  let nearest: { country: number; distance: number } | null = null;
  for (const land of allLands()) {
    const distance = geoDistance(land.middle, at);
    if (distance > land.radius + NEAR_PX * px) continue;
    if (
      2 * land.radius < TINY_PX * px &&
      distance < ON_IT_PX * px &&
      (onIt === null || distance < onIt.distance)
    )
      onIt = { country: land.country, distance };
    if (
      distance < NEAR_PX * px &&
      (nearest === null || distance < nearest.distance)
    )
      nearest = { country: land.country, distance };
    if (inside === null && geoContains(land.geometry, at))
      inside = land.country;
  }
  return onIt?.country ?? inside ?? nearest?.country ?? null;
}

/** The view a country opens on: itself, and enough of its surroundings to place it. */
export function openingCamera(country: number, size: BoxSize): AtlasCamera {
  const { centre, openingKm } = COUNTRIES[country]!;
  return {
    centre,
    kmPerPx: Math.min(
      Math.max(openingKm[0] / size.width, openingKm[1] / size.height),
      farthestKmPerPx(size),
    ),
  };
}
