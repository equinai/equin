import type { ReactElement } from "react";
import type { Capital } from "../../shared/capital";
import type { AtlasCamera, BoxSize } from "../internal/camera";
import capitalsJson from "../internal/capitals.json";
import { placeLabels } from "../internal/labels";
import { CountryFlag } from "./country-flag";
import { MapName } from "./map-name";

// JSON's inferred type has no tuples: the script that writes the file types it.
const CAPITALS = capitalsJson as unknown as Readonly<
  Record<string, Capital | null>
>;

export interface CountryLabelsProps {
  readonly name: string;
  /** The place clicked, [longitude, latitude]: the name stays on it. */
  readonly at: readonly [number, number];
  readonly camera: AtlasCamera;
  readonly size: BoxSize;
  /** The corner the globe covers, px from the bottom left. */
  readonly covered: BoxSize;
}

/**
 * A clicked country, written on the map: its name where it was clicked, its
 * flag beside it, and a named dot on its capital. A capital out of view is
 * written under the name instead.
 */
export function CountryLabels({
  name,
  at,
  camera,
  size,
  covered,
}: CountryLabelsProps): ReactElement {
  const capital = CAPITALS[name];
  if (capital === undefined)
    throw new Error(`world-atlas: no capital of "${name}"`);
  const placed = placeLabels({ name, at, capital, camera, size, covered });
  return (
    <>
      {capital !== null && placed.capital !== null ? (
        <svg
          className="world-atlas-capital"
          width={size.width}
          height={size.height}
        >
          <circle
            className="wa-capital"
            cx={placed.capital.x}
            cy={placed.capital.y}
            r={4}
          />
          <text
            className="wa-capital-name"
            x={placed.capital.textX}
            y={placed.capital.y}
            textAnchor={placed.capital.anchor}
            dominantBaseline="central"
          >
            {capital.name}
          </text>
        </svg>
      ) : null}
      {placed.name !== null ? (
        <MapName
          name={name}
          {...placed.name}
          beside={<CountryFlag name={name} />}
          under={
            capital !== null && placed.capital === null
              ? capital.name
              : undefined
          }
        />
      ) : null}
    </>
  );
}
