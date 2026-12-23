import type { GeometryCollection, Topology } from "topojson-specification";

/** One level of detail: the countries in `WorldData.countries`' order. */
export type WorldLevel = Topology<{ countries: GeometryCollection }>;

/** What `scripts/build-world.ts` writes to `world.json`. */
export interface WorldData {
  readonly countries: readonly {
    readonly name: string;
    /** The middle of its main parts, [longitude, latitude]. */
    readonly centre: readonly [number, number];
    /** Half the size of its main parts' box, and their land. */
    readonly halfWidthKm: number;
    readonly halfHeightKm: number;
    readonly areaKm2: number;
    /** The width and height its opening view shows at least: it, and enough around it to place it. */
    readonly openingKm: readonly [number, number];
  }[];
  /** Close up. */
  readonly fine: WorldLevel;
  /** The whole globe, or a view nearly as wide. */
  readonly coarse: WorldLevel;
}
