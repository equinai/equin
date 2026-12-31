// The pins stay on the map while it glides after a drag is let go. Throws the
// Places map and checks that the pin canvas was repainted on the glide's
// frames, and that at rest each pin moved exactly as far as the map did.
// Needs saved places with a location around the opening view.
//
// Usage:
//   ./equin run plugins/map/plugins/google/e2e/drag-inertia.ts
//
// Exits non-zero when the pins did not follow.

import {
  pathUrl,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import { pinsOnScreen } from "@plugins/map/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";

export const e2e = {
  kind: "test",
  target: "build",
  writes: false,
  run: {
    manual: ["accounts", "stateful"],
    why: "Needs the Google Maps live map and saved located places on the deploy.",
  },
} satisfies E2eScript;

/** One animation frame: where the map draws a fixed place, and the pin canvas repaints so far. */
interface Sample {
  x: number;
  y: number;
  repaints: number;
}
type GlideWindow = Window & {
  __map?: google.maps.Map;
  __repaints?: number;
  __released?: number;
  __samples?: Sample[];
};

await withBrowser(async (h) => {
  const { page } = await h.session({
    viewport: { width: 1440, height: 900 },
    colorScheme: "light",
  });
  await page.goto(pathUrl("/places"));
  await pinsOnScreen(page);
  await page.waitForTimeout(3000);

  // The map instance (from the canvas's own calls) and the canvas's repaints.
  await page.evaluate(() => {
    const w = window as GlideWindow;
    const maps = google.maps.Map.prototype;
    const getCenter = maps.getCenter;
    maps.getCenter = function (this: google.maps.Map) {
      w.__map = this;
      return getCenter.call(this);
    };
    w.__repaints = 0;
    const ctx = CanvasRenderingContext2D.prototype;
    const clearRect = ctx.clearRect;
    ctx.clearRect = function (...args) {
      if (
        this.canvas instanceof HTMLCanvasElement &&
        this.canvas.dataset.mapPinCanvas !== undefined
      )
        w.__repaints = (w.__repaints ?? 0) + 1;
      clearRect.apply(this, args);
    };
  });

  // A spot where the press lands on the map: no pin near it, no chrome over it.
  const pins = await pinsOnScreen(page);
  const free = await page.evaluate((taken) => {
    for (let y = 200; y < innerHeight - 200; y += 20)
      for (let x = innerWidth - 300; x > innerWidth / 2; x -= 20) {
        const at = document.elementFromPoint(x, y);
        if (
          at?.closest(".gm-style") != null &&
          taken.every((p) => Math.hypot(p.x - x, p.y - y) > 60)
        )
          return { x, y };
      }
    return null;
  }, pins);
  if (free === null) throw new Error("no free spot on the map to drag from");

  const fling = async (dx: number, dy: number) => {
    await page.mouse.move(free.x, free.y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) {
      await page.mouse.move(free.x + dx * i, free.y + dy * i);
      await page.waitForTimeout(12);
    }
    await page.mouse.up();
  };
  // A first small drag: the canvas's repaints hand the map instance over.
  await fling(-2, 0);
  await page.waitForTimeout(1500);

  const before = await pinsOnScreen(page);
  await page.evaluate(() => {
    const w = window as GlideWindow;
    const map = w.__map;
    if (map === undefined) throw new Error("the pin canvas never repainted");
    const place = map.getCenter();
    if (place === undefined) throw new Error("the map has no centre");
    const overlay = new google.maps.OverlayView();
    overlay.onAdd = () => {};
    overlay.onRemove = () => {};
    const samples: Sample[] = [];
    w.__samples = samples;
    // The map redraws overlays through this: each call is a frame of its own.
    overlay.draw = () => {
      const at = overlay.getProjection().fromLatLngToContainerPixel(place);
      if (at === null) throw new Error("the projection cannot place a point");
      samples.push({ x: at.x, y: at.y, repaints: w.__repaints ?? 0 });
    };
    overlay.setMap(map);
    addEventListener("pointerup", () => (w.__released = samples.length), true);
  });
  await page.waitForTimeout(500);
  await fling(-30, 10);
  await page.waitForTimeout(2000);
  const after = await pinsOnScreen(page);
  const { samples, released } = await page.evaluate(() => {
    const w = window as GlideWindow;
    return { samples: w.__samples ?? [], released: w.__released ?? 0 };
  });

  const first = samples[0];
  const last = samples.at(-1);
  if (first === undefined || last === undefined)
    throw new Error("the map never drew");
  // From the last frame drawn under the pointer on.
  const glide = samples.slice(Math.max(0, released - 1));
  const start = glide[0];
  const travelled =
    start === undefined ? 0 : Math.hypot(last.x - start.x, last.y - start.y);
  if (start === undefined || travelled < 10)
    throw new Error(`the map did not glide (${travelled.toFixed(1)}px)`);
  const moves = glide.filter(
    (s, i) => i > 0 && (s.x !== glide[i - 1]?.x || s.y !== glide[i - 1]?.y),
  ).length;
  const repaints = last.repaints - start.repaints;
  console.log(
    `glide: ${travelled.toFixed(0)}px in ${moves} frames, pins repainted ${repaints}×`,
  );

  // Each pin named once in both lists: how far it is from where the map took it.
  const only = (list: typeof before, label: string) => {
    const named = list.filter((p) => p.label === label);
    return named.length === 1 ? named[0] : undefined;
  };
  const off = before.flatMap((p) => {
    const a = only(before, p.label);
    const b = only(after, p.label);
    if (a === undefined || b === undefined) return [];
    return [
      Math.hypot(
        b.x - a.x - (last.x - first.x),
        b.y - a.y - (last.y - first.y),
      ),
    ];
  });
  if (off.length === 0) throw new Error("no pin on screen before and after");
  const worst = Math.max(...off);
  console.log(`${off.length} pins at rest: worst ${worst.toFixed(1)}px off`);

  if (repaints < moves - 1)
    throw new Error("the pins did not follow the map's glide");
  if (worst > 2) throw new Error("the pins came to rest off the map");
  console.log("the pins follow the map's glide ✓");
});
