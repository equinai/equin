// Snow settled on a finished painting — a building, a boulder, a lamp post, a
// crate: it lies along the TOP of the painting's solid outline, wherever an
// edge looks at the sky. Cut from the painting itself (its silhouette minus
// the same silhouette a few px lower), so it needs to know nothing of what was
// painted: every building carries it, whatever its painter laid of its own.
// Compositing only — no pixel is read back.

import { canvas, ctx2d, setFilter } from "./kit";
import { silhouetteFilter } from "./silhouette";

/** The snow's body and the cool edge under it, deepest first: [depth (painting px at 1×), colour, alpha]. */
const LAYERS = [
  [5.5, "#9fb4d6", 0.34],
  [3.6, "#eef2f6", 0.9],
  [2.2, "#ffffff", 0.95],
] as const;

// scratch canvases, grown to the largest painting capped so far
const sil = canvas(1, 1);
const band = canvas(1, 1);

/**
 * Caps the painting `c` with snow, in place. `k`: its px per world px (a
 * sprite or a building is painted at 2×). Shadows and washes fainter than the
 * hit threshold are not the thing itself: they get none.
 */
export function snowCap(c: HTMLCanvasElement, k = 2): void {
  const w = c.width;
  const h = c.height;
  if (!w || !h) return;
  for (const s of [sil, band]) {
    if (s.width < w) s.width = w;
    if (s.height < h) s.height = h;
  }
  const sg = ctx2d(sil);
  sg.globalCompositeOperation = "copy";
  setFilter(sg, silhouetteFilter());
  sg.clearRect(0, 0, sil.width, sil.height);
  sg.drawImage(c, 0, 0);
  setFilter(sg, "none");
  const bg = ctx2d(band);
  const g = ctx2d(c);
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = "source-atop"; // only on the painting, never round it
  for (const [depth, col, alpha] of LAYERS) {
    bg.globalCompositeOperation = "copy";
    bg.clearRect(0, 0, band.width, band.height);
    bg.drawImage(sil, 0, 0, w, h, 0, 0, w, h);
    // what has nothing of the painting `depth` px above it: its top edges
    bg.globalCompositeOperation = "destination-out";
    bg.drawImage(sil, 0, 0, w, h, 0, Math.round(depth * k), w, h);
    bg.globalCompositeOperation = "source-in";
    bg.fillStyle = col;
    bg.fillRect(0, 0, w, h);
    g.globalAlpha = alpha;
    g.drawImage(band, 0, 0, w, h, 0, 0, w, h);
  }
  g.restore();
}
