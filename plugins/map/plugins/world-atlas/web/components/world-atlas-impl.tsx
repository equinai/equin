import { useMemo, useState, type ReactElement } from "react";
import { Pin } from "@plugins/primitives/plugins/css/plugins/pin/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Surface } from "@plugins/primitives/plugins/css/plugins/surface/web";
import { useElementSize } from "@plugins/primitives/plugins/dom/plugins/element-size/web";
import { IconButton } from "@plugins/primitives/plugins/icon-button/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import {
  boundCamera,
  dragCamera,
  farthestKmPerPx,
  zoomCamera,
  type AtlasCamera,
} from "../internal/camera";
import { COUNTRIES, countryIndex, openingCamera } from "../internal/world";
import { AtlasView, type AtlasPointer, type PickedPlace } from "./atlas-view";
import { CountryLabels } from "./country-labels";
import "./world-atlas.css";

const zoomInIcon = symbol("add");
const zoomOutIcon = symbol("remove");
const resetIcon = symbol("my-location");

const GLOBE = { width: 104, height: 104 };
/** What one press of a zoom button does. */
const BUTTON_ZOOM = 1.7;

export interface WorldAtlasProps {
  /** The country to show, highlighted: a name `isAtlasCountry` knows. */
  readonly country: string;
}

/**
 * Where a country is: a close-up of it among its neighbours, and a globe in
 * its corner. Both look at one place, so moving either moves the other. Dragging moves,
 * the wheel, a pinch and the buttons zoom the close-up, and the country under
 * the pointer is lit and named. A click on one writes its flag and
 * name there and puts a dot on its capital; a click on it again, or on the
 * sea, takes them away.
 */
export function WorldAtlas({ country }: WorldAtlasProps): ReactElement {
  // Another country is another map: its moves and its opening view are its own.
  return <CountryAtlas key={country} country={country} />;
}

function CountryAtlas({ country }: WorldAtlasProps): ReactElement {
  const shown = countryIndex(country);
  const [ref, size] = useElementSize<{ width: number; height: number }>(
    (s) => s,
  );
  const measured = size.width > 0 && size.height > 0;
  const opening = useMemo(
    () => (measured ? openingCamera(shown, size) : null),
    [shown, measured, size],
  );
  /** Where the user took it; null until they do. */
  const [moved, setMoved] = useState<AtlasCamera | null>(null);
  const [pointer, setPointer] = useState<
    ({ readonly on: "globe" | "close" } & AtlasPointer) | null
  >(null);
  /** The country clicked, and where. */
  const [picked, setPicked] = useState<PickedPlace | null>(null);
  const togglePick = (p: PickedPlace | null) =>
    setPicked(p === null || p.country === picked?.country ? null : p);
  const camera =
    moved !== null && measured ? boundCamera(moved, size) : opening;
  const globe =
    camera === null
      ? null
      : { centre: camera.centre, kmPerPx: farthestKmPerPx(GLOBE) };

  const pointOn = (on: "globe" | "close") => (p: AtlasPointer | null) =>
    setPointer(p === null ? null : { on, ...p });
  const zoom = (factor: number) => {
    if (camera !== null)
      setMoved(zoomCamera(camera, camera.kmPerPx / factor, 0, 0, size));
  };

  return (
    <div
      className="world-atlas"
      role="group"
      aria-label={`Map: where ${country} is`}
      // A press here moves the map: it takes no focus and selects no text, so
      // the screen around keeps its keys.
      onMouseDown={(e) => e.preventDefault()}
    >
      <div className="world-atlas-close" ref={ref}>
        {camera !== null && globe !== null ? (
          <>
            <AtlasView
              camera={camera}
              size={size}
              shown={shown}
              picked={picked?.country ?? null}
              pointer={pointer?.on === "close" ? pointer : null}
              onPointer={pointOn("close")}
              onPick={togglePick}
              onDrag={(from, dx, dy) =>
                setMoved(dragCamera(from, dx, dy, size))
              }
              onZoom={(from, factor, x, y) =>
                setMoved(
                  zoomCamera(
                    from,
                    from.kmPerPx / factor,
                    x - size.width / 2,
                    y - size.height / 2,
                    size,
                  ),
                )
              }
            />
            {picked === null ? null : (
              <CountryLabels
                name={COUNTRIES[picked.country]!.name}
                at={picked.at}
                camera={camera}
                size={size}
                covered={GLOBE}
              />
            )}
            <Pin to="bottom-left" offset="xs">
              <AtlasView
                camera={globe}
                size={GLOBE}
                shown={shown}
                picked={picked?.country ?? null}
                round
                pointer={pointer?.on === "globe" ? pointer : null}
                onPointer={pointOn("globe")}
                onPick={(p) => {
                  togglePick(p);
                  // Its labels are on the close-up: bring it there.
                  if (p !== null && p.country !== picked?.country)
                    setMoved({ ...camera, centre: p.at });
                }}
                onDrag={(from, dx, dy) =>
                  setMoved({
                    ...camera,
                    centre: dragCamera(from, dx, dy, GLOBE).centre,
                  })
                }
              />
            </Pin>
            <Pin to="bottom-right" offset="xs">
              <Surface level="float">
                <Stack direction="col" gap="none">
                  {moved !== null ? (
                    <IconButton
                      icon={resetIcon}
                      label={`Back to ${country}`}
                      tooltipSide="left"
                      onClick={() => setMoved(null)}
                    />
                  ) : null}
                  <IconButton
                    icon={zoomInIcon}
                    label="Zoom in"
                    tooltipSide="left"
                    onClick={() => zoom(BUTTON_ZOOM)}
                  />
                  <IconButton
                    icon={zoomOutIcon}
                    label="Zoom out"
                    tooltipSide="left"
                    onClick={() => zoom(1 / BUTTON_ZOOM)}
                  />
                </Stack>
              </Surface>
            </Pin>
          </>
        ) : null}
      </div>
    </div>
  );
}
