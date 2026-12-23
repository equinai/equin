// Builds the atlas' data (web/internal/world.json, core/internal/country-names.json)
// from Natural Earth's 1:10m countries and map units (public domain):
//
//   ./equin run plugins/map/plugins/world-atlas/scripts/build-world.ts <dir>
//
// `<dir>` holds ne_10m_admin_0_countries.geojson and
// ne_10m_admin_0_map_units.geojson (github.com/nvkelso/natural-earth-vector,
// geojson/). Run by hand when the data or a choice below changes.
import { join } from "node:path";
import {
  geoArea,
  geoAzimuthalEqualArea,
  geoCentroid,
  geoContains,
  geoDistance,
} from "d3-geo";
import type {
  Feature,
  FeatureCollection,
  GeoJsonObject,
  MultiPolygon,
  Polygon,
  Position,
} from "geojson";
import { feature, mergeArcs, quantize } from "topojson-client";
import { topology } from "topojson-server";
import { presimplify } from "topojson-simplify";
import type {
  GeometryCollection,
  MultiPolygon as TopoMultiPolygon,
  Topology,
} from "topojson-specification";
import { readFile } from "@plugins/packages/plugins/timed-fs/core";
import type { WorldData } from "../shared/world-data";

type Rings = Position[][];
type NeFeature = Feature<Polygon | MultiPolygon, { NAME_EN: string }>;

const EARTH_KM = 6371;
const PLUGIN = join(import.meta.dir, "..");
const dir = process.argv[2];
if (dir === undefined)
  throw new Error("usage: build-world.ts <natural-earth-dir>");
const read = async (name: string) =>
  JSON.parse(await readFile(join(dir, name), "utf8")) as FeatureCollection & {
    features: NeFeature[];
  };

/** Natural Earth's English name → the everyday name the atlas says. */
const NAMES: Record<string, string> = {
  "Czech Republic": "Czechia",
  "Ivory Coast": "Côte d'Ivoire",
  "People's Republic of China": "China",
  "The Gambia": "Gambia",
  "The Bahamas": "Bahamas",
  "United States of America": "United States",
  "Democratic Republic of the Congo": "DR Congo",
  "East Timor": "Timor-Leste",
  "Federated States of Micronesia": "Micronesia",
  "United States Virgin Islands": "US Virgin Islands",
  Åland: "Åland Islands",
  Cocos: "Cocos (Keeling) Islands",
};
/** Drawn on their own by Natural Earth, part of a country here (the UN's view). */
const PART_OF: Record<string, string> = {
  Somaliland: "Somalia",
  "Turkish Republic of Northern Cyprus": "Cyprus",
  "United Nations Buffer Zone in Cyprus": "Cyprus",
  "Dhekelia Cantonment": "Cyprus",
  "Akrotiri Sovereign Base Area": "Cyprus",
  Baikonur: "Kazakhstan",
  "Guantanamo Bay Naval Base": "Cuba",
  "Brazilian Island": "Brazil",
};
/** Drawn inside another country by the countries file; taken from the map units. */
const OWN_UNITS = ["Martinique", "Cocos", "Christmas Island"];
/** Western Sahara's northern border. */
const WESTERN_SAHARA_LAT = 27.667;
/** Where the opening view looks, for a country spread over an ocean. */
const CENTRE: Record<string, [number, number]> = {
  Kiribati: [173, 1.4],
  "Saint Helena": [-5.7, -15.97],
};
/** How far (km) from its largest part a country's parts still count in its opening view. */
const REACH_KM: Record<string, number> = {
  Portugal: 600,
  Ecuador: 600,
  Norway: 900,
  Indonesia: 3000,
  Mauritius: 200,
  Seychelles: 300,
  "Saint Helena": 300,
  Palau: 200,
};
const REACH_DEFAULT_KM = 1300;

const ringsOf = (g: Polygon | MultiPolygon): Rings[] =>
  g.type === "Polygon" ? [g.coordinates] : g.coordinates;
const inBox = (p: Rings, [w, s, e, n]: [number, number, number, number]) =>
  p[0]!.every(([x, y]) => x! > w && x! < e && y! > s && y! < n);

/** The part of a ring on one side of a parallel. */
function clipRing(ring: Position[], lat: number, south: boolean): Position[] {
  const inside = (p: Position) => (south ? p[1]! <= lat : p[1]! >= lat);
  const out: Position[] = [];
  for (let i = 0; i < ring.length - 1; i++) {
    const a = ring[i]!;
    const b = ring[i + 1]!;
    if (inside(a)) out.push(a);
    if (inside(a) !== inside(b))
      out.push([
        a[0]! + ((b[0]! - a[0]!) * (lat - a[1]!)) / (b[1]! - a[1]!),
        lat,
      ]);
  }
  if (out.length > 0) out.push(out[0]!);
  return out;
}
const clipPolygons = (ps: Rings[], lat: number, south: boolean) =>
  ps
    .map((p) =>
      p.map((r) => clipRing(r, lat, south)).filter((r) => r.length > 3),
    )
    .filter((p) => p.length > 0);

const countries = new Map<string, Rings[]>();
const add = (ne: string, ps: Rings[]) => {
  const name = NAMES[ne] ?? ne;
  countries.set(name, [...(countries.get(name) ?? []), ...ps]);
};
for (const f of (await read("ne_10m_admin_0_countries.geojson")).features) {
  const ne = f.properties.NAME_EN;
  let ps = ringsOf(f.geometry);
  if (ne === "Australian Indian Ocean Territories") continue;
  // Martinique is its own unit below.
  if (ne === "France") ps = ps.filter((p) => !inBox(p, [-62, 14, -60, 15.2]));
  if (ne === "Russia") {
    const crimea = ps.filter((p) => inBox(p, [32, 44, 37, 46.5]));
    if (crimea.length === 0)
      throw new Error("no Crimea polygon in Russia: check the data");
    add("Ukraine", crimea);
    ps = ps.filter((p) => !crimea.includes(p));
  }
  if (ne === "Morocco") {
    add("Western Sahara", clipPolygons(ps, WESTERN_SAHARA_LAT, true));
    ps = clipPolygons(ps, WESTERN_SAHARA_LAT, false);
  }
  add(PART_OF[ne] ?? ne, ps);
}
for (const f of (await read("ne_10m_admin_0_map_units.geojson")).features)
  if (OWN_UNITS.includes(f.properties.NAME_EN))
    add(f.properties.NAME_EN, ringsOf(f.geometry));

const names = [...countries.keys()].sort((a, b) => a.localeCompare(b, "en"));

const planarArea = (r: Position[]) => {
  let a = 0;
  for (let i = 0; i < r.length - 1; i++)
    a += r[i]![0]! * r[i + 1]![1]! - r[i + 1]![0]! * r[i]![1]!;
  return Math.abs(a / 2);
};

/**
 * One level of detail. An arc keeps the points that matter at the size of the
 * smallest country it borders (`detail` parts across it), never coarser than
 * `coarsest` (deg², the area a dropped point may change); islands under
 * `speck` deg² go unless they are a real part of their country. `complete`:
 * every country must still have a shape (far out, a tiny one may be none).
 */
function level({
  coarsest,
  detail,
  speck,
  grid,
  complete,
}: {
  coarsest: number;
  detail: number;
  speck: number;
  grid: number;
  complete: boolean;
}): Topology<{ countries: GeometryCollection }> {
  const kept = names.map((n) => {
    const ps = countries.get(n)!;
    const areas = ps.map((p) => planarArea(p[0]!));
    const total = areas.reduce((a, b) => a + b, 0);
    const largest = Math.max(...areas);
    return ps
      .filter(
        (_, i) =>
          areas[i] === largest ||
          areas[i]! >= speck ||
          areas[i]! > total * 0.02,
      )
      .map((p) => [
        p[0]!,
        ...p.slice(1).filter((h) => planarArea(h) >= speck / 20),
      ]);
  });
  const topo = presimplify(
    topology(
      {
        countries: {
          type: "GeometryCollection",
          geometries: kept.map((coordinates) => ({
            type: "MultiPolygon",
            coordinates,
          })),
        } as GeoJsonObject,
      },
      1e7,
    ) as unknown as Topology<{ countries: GeometryCollection }>,
  );
  const sizeOf = kept.map((ps) =>
    Math.sqrt(Math.max(...ps.map((p) => planarArea(p[0]!)))),
  );
  const threshold = topo.arcs.map(() => coarsest);
  const geometries = topo.objects.countries.geometries as TopoMultiPolygon[];
  geometries.forEach((g, i) => {
    const t = (sizeOf[i]! / detail) ** 2;
    for (const a of g.arcs.flat(2)) {
      const k = a < 0 ? ~a : a;
      threshold[k] = Math.min(threshold[k]!, t);
    }
  });
  // Presimplified points carry their weight third.
  topo.arcs = topo.arcs.map((arc, i) =>
    arc
      .filter(
        (p, j) =>
          j === 0 ||
          j === arc.length - 1 ||
          (p as number[])[2]! >= threshold[i]!,
      )
      .map((p) => [p[0]!, p[1]!]),
  );
  topo.objects.countries.geometries = geometries.map((g) => {
    // Parts of one country that touch (Crimea and Ukraine) become one.
    const merged = mergeArcs(
      topo as never,
      [g] as never,
    ) as unknown as TopoMultiPolygon;
    return { type: "MultiPolygon", arcs: merged.arcs };
  });
  const out = quantize(topo as never, grid) as unknown as Topology<{
    countries: GeometryCollection;
  }>;
  // A ring simplified to a line, or turned inside out, would fill the globe.
  out.objects.countries.geometries = (
    out.objects.countries.geometries as TopoMultiPolygon[]
  ).map((g, i) => {
    const polygons = (
      feature(out as never, g as never) as unknown as Feature<MultiPolygon>
    ).geometry.coordinates;
    const arcs = g.arcs.filter((_, k) => {
      const area = geoArea({
        type: "Polygon",
        coordinates: [polygons[k]![0]!],
      });
      return area > 0 && area < 2 * Math.PI;
    });
    if (complete && arcs.length === 0)
      throw new Error(`${names[i]} is lost at this level`);
    return { type: "MultiPolygon", arcs };
  });
  return out;
}

/** The shape of the view the openings are made for (width / height). */
const OPENING_ASPECT = 1.7;
/** The least an opening view is wide, half of it: a country among its neighbours. */
const OPENING_HALF_KM = 900;
/** How much room the country leaves around itself. */
const OPENING_ROOM = 1.9;
/** A country under this share of the view is hard to place: widen until… */
const SMALL_SHARE = 0.06;
/** …other land fills this share of it, … */
const OTHER_LAND_SHARE = 0.07;
/** …or half the view is this wide. */
const WIDEST_HALF_KM = 3800;
/** Samples along each side of a view when measuring the land in it. */
const SAMPLES = 24;

/** Every landmass far out, and the circle that holds it. */
function landsOf(level: Topology<{ countries: GeometryCollection }>) {
  return level.objects.countries.geometries.flatMap((g, i) =>
    (
      feature(level as never, g as never) as unknown as Feature<MultiPolygon>
    ).geometry.coordinates.map((coordinates) => {
      const shape: Polygon = { type: "Polygon", coordinates };
      const middle = geoCentroid(shape);
      const radius = Math.max(
        ...coordinates[0]!.map((p) =>
          geoDistance(middle, p as [number, number]),
        ),
      );
      return { name: names[i]!, shape, middle, radius };
    }),
  );
}

/** The size (km) a country's opening view shows at least. */
function openingKm(
  name: string,
  of: {
    centre: readonly [number, number];
    halfWidthKm: number;
    halfHeightKm: number;
    areaKm2: number;
  },
  lands: ReturnType<typeof landsOf>,
): [number, number] {
  let half = Math.max(
    of.halfWidthKm * OPENING_ROOM,
    of.halfHeightKm * OPENING_ROOM * OPENING_ASPECT,
    OPENING_HALF_KM,
  );
  const others = lands.filter((l) => l.name !== name);
  const otherLandShare = () => {
    const at = geoAzimuthalEqualArea()
      .rotate([-of.centre[0], -of.centre[1]])
      .scale(EARTH_KM)
      .translate([0, 0]);
    let hits = 0;
    for (let i = 0; i < SAMPLES; i++)
      for (let j = 0; j < SAMPLES; j++) {
        const p = at.invert!([
          (((i + 0.5) / SAMPLES) * 2 - 1) * half,
          ((((j + 0.5) / SAMPLES) * 2 - 1) * half) / OPENING_ASPECT,
        ])!;
        if (
          others.some(
            (l) =>
              geoDistance(l.middle, p) <= l.radius && geoContains(l.shape, p),
          )
        )
          hits++;
      }
    return hits / SAMPLES ** 2;
  };
  if (of.areaKm2 < ((4 * half * half) / OPENING_ASPECT) * SMALL_SHARE)
    while (half < WIDEST_HALF_KM && otherLandShare() < OTHER_LAND_SHARE)
      half *= 1.15;
  return [Math.round(2 * half), Math.round((2 * half) / OPENING_ASPECT)];
}

/** Where a country is and how big: its main parts, not its far-off ones. */
function extent(
  name: string,
): Omit<WorldData["countries"][number], "name" | "openingKm"> {
  const parts = countries
    .get(name)!
    .map((coordinates) => {
      const g: Polygon = { type: "Polygon", coordinates };
      return { coordinates, area: geoArea(g), middle: geoCentroid(g) };
    })
    .sort((a, b) => b.area - a.area);
  const main = parts[0]!;
  const seed = CENTRE[name] ?? main.middle;
  const reach = REACH_KM[name] ?? REACH_DEFAULT_KM;
  const near = parts.filter(
    (p) =>
      geoDistance(p.middle, seed) * EARTH_KM < reach &&
      (p.area > main.area * 0.0005 || main.area < 1e-4),
  );
  const focus = near.length > 0 ? near : [main];
  const flat = geoAzimuthalEqualArea()
    .rotate([-seed[0], -seed[1]])
    .scale(EARTH_KM)
    .translate([0, 0]);
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of focus)
    for (const c of p.coordinates[0]!) {
      const [x, y] = flat(c as [number, number])!;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  const centre = flat.invert!([(x0 + x1) / 2, (y0 + y1) / 2])!;
  const round = (v: number, d: number) => Number(v.toFixed(d));
  return {
    centre: [round(centre[0], 3), round(centre[1], 3)],
    halfWidthKm: round((x1 - x0) / 2, 1),
    halfHeightKm: round((y1 - y0) / 2, 1),
    areaKm2: round(focus.reduce((a, p) => a + p.area, 0) * EARTH_KM ** 2, 1),
  };
}

const coarse = level({
  coarsest: 0.06,
  detail: 20,
  speck: 0.3,
  grid: 1e4,
  complete: false,
});
const farLands = landsOf(coarse);
const data: WorldData = {
  countries: names.map((name) => {
    const of = extent(name);
    return { name, ...of, openingKm: openingKm(name, of, farLands) };
  }),
  fine: level({
    coarsest: 0.0012,
    detail: 90,
    speck: 0.006,
    grid: 1e6,
    complete: true,
  }),
  coarse,
};
await Bun.write(
  join(PLUGIN, "web/internal/world.json"),
  JSON.stringify(data) + "\n",
);
await Bun.write(
  join(PLUGIN, "core/internal/country-names.json"),
  JSON.stringify(names, null, 2) + "\n",
);
const kb = (v: unknown) => {
  const s = JSON.stringify(v);
  return `${Math.round(s.length / 1000)} KB (${Math.round(Bun.gzipSync(Buffer.from(s)).length / 1000)} gzipped)`;
};
console.log(
  names.length,
  "countries; fine",
  kb(data.fine),
  "; coarse",
  kb(data.coarse),
);
