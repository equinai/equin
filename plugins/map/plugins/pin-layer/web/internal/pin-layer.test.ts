import { expect, test } from "bun:test";
import type { MapTextStyle } from "@plugins/map/web";
import type { PinPainter } from "./painter";
import { PinLayer, type LayerFrame } from "./pin-layer";

function counting(): { painter: PinPainter; begins: () => number } {
  let begins = 0;
  return {
    painter: {
      begin: () => {
        begins++;
      },
      sprite: () => {},
      text: () => {},
      measureBeside: () => ({ width: 0, height: 0 }),
    },
    begins: () => begins,
  };
}

const text: MapTextStyle = { font: "12px a", countFont: "11px a" };

/** A map panned `dx` px. */
function frame(dx: number): LayerFrame {
  return {
    width: 100,
    height: 80,
    dpr: 2,
    tiles: "light" as LayerFrame["tiles"],
    text,
    project: ({ lat, lng }) => ({ x: lng + dx, y: -lat }),
  };
}

test("a frame drawn again with nothing changed draws nothing", () => {
  const { painter, begins } = counting();
  const layer = new PinLayer(
    painter,
    () => {},
    (err) => {
      throw err;
    },
  );
  layer.render(frame(0));
  layer.render(frame(0));
  expect(begins()).toBe(1);
  // The projection answers differently (a pan, a frame of a glide): drawn.
  layer.render(frame(1));
  expect(begins()).toBe(2);
  // A new scene (even an equal one) is drawn.
  layer.setScene([], 2);
  layer.render(frame(1));
  expect(begins()).toBe(3);
});

test("a frame that throws midway is drawn again on its next ask", () => {
  const { painter, begins } = counting();
  const layer = new PinLayer(
    painter,
    () => {},
    (err) => {
      throw err;
    },
  );
  // A scene with one item whose sprite is missing still projects it.
  const item = {
    id: "a",
    position: { lat: 1, lng: 2 },
    mark: {
      kind: "mark",
      key: "k",
      svg: "<svg/>",
      width: 10,
      height: 10,
      anchor: { x: 5, y: 10 },
      labelAt: { x: 10, centerY: 5 },
    },
    z: 0,
    texts: [],
    lifted: false,
  } as const;
  (layer as unknown as { scene: unknown }).scene = [item];
  let fail = true;
  const throwing: LayerFrame = {
    ...frame(0),
    // The item's own position fails, once the frame has begun.
    project: (position) => {
      if (fail && position === item.position) throw new Error("cannot place");
      return { x: 0, y: 0 };
    },
  };
  expect(() => layer.render(throwing)).toThrow("cannot place");
  fail = false;
  layer.render(throwing);
  expect(begins()).toBe(2);
  // Drawn now: its repeat draws nothing — until the surface is cleared.
  layer.render(throwing);
  expect(begins()).toBe(2);
  layer.surfaceCleared();
  layer.render(throwing);
  expect(begins()).toBe(3);
});
