// The pairs as pictures: per layout area, one contact sheet whose rows are
// the area's pairs — the mock's element cropped beside the app's, each row
// captioned with its number, how it was paired and its verdict — so a wrong
// pair (two unrelated elements side by side) is seen at a glance, by an agent
// opening one image or by the user.
//
// Composed INSIDE the page on a canvas, as the harness's diffImages does:
// Chromium owns the PNG codec, so nothing here parses an image format.

import type { Page } from "playwright";
import type { NodeBox } from "./tree";

export interface CropRow {
  /** The row's caption: `#12 [order] Play — different: shape, icon`. */
  caption: string;
  /** Each side's element box, in its own document's viewport (the tree's boxes). */
  mock: NodeBox;
  app: NodeBox;
  /** Draw the caption in the attention colour. */
  different: boolean;
}

export interface SideShot {
  png: Buffer;
  /** The document's view size the boxes are in (its CSS px): the picture's scale is read against it. */
  view: { w: number; h: number };
}

/** The most a crop is drawn at, CSS px of the sheet: a sidebar shrinks, a glyph is enlarged up to 2× its captured pixels. */
const CELL = { w: 300, h: 96 };

/**
 * One sheet: a row per pair, the two crops side by side. A box outside the
 * captured view (a row scrolled past the fold) is drawn as `off screen`,
 * never as a crop of something else.
 */
export async function cropSheet(
  page: Page,
  mock: SideShot,
  app: SideShot,
  rows: readonly CropRow[],
  title: string,
): Promise<Buffer> {
  const b64 = await page.evaluate(
    async ({ mB64, aB64, mView, aView, rows, title, cell }) => {
      const load = async (b64: string): Promise<HTMLImageElement> => {
        const img = new Image();
        img.src = `data:image/png;base64,${b64}`;
        await img.decode();
        return img;
      };
      const M = await load(mB64);
      const A = await load(aB64);
      const PAD = 6;
      const CAP = 18;
      const GAP = 12;
      const width = PAD + cell.w + GAP + cell.w + PAD;
      const rowH = CAP + cell.h + GAP;
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = 28 + rows.length * rowH + PAD;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("cropSheet: no 2d context");
      ctx.fillStyle = "#1c1c1f";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.font = "13px system-ui, sans-serif";
      ctx.fillStyle = "#e6e6e6";
      ctx.fillText(`${title}   — mock (left) · app (right)`, PAD, 18);
      const draw = (
        img: HTMLImageElement,
        view: { w: number; h: number },
        box: { x: number; y: number; w: number; h: number },
        x0: number,
        y0: number,
      ): void => {
        const s = img.width / view.w;
        // A margin around the element, so its edge and what sits next to it show.
        const m = 4;
        const sx = Math.max(0, (box.x - m) * s);
        const sy = Math.max(0, (box.y - m) * s);
        const ex = Math.min(img.width, (box.x + box.w + m) * s);
        const ey = Math.min(img.height, (box.y + box.h + m) * s);
        ctx.strokeStyle = "#3a3a40";
        ctx.strokeRect(x0 + 0.5, y0 + 0.5, cell.w - 1, cell.h - 1);
        if (ex - sx < 1 || ey - sy < 1) {
          ctx.fillStyle = "#8a8a90";
          ctx.fillText("off screen", x0 + 8, y0 + cell.h / 2);
          return;
        }
        const k = Math.min(cell.w / (ex - sx), cell.h / (ey - sy), 2);
        const dw = (ex - sx) * k;
        const dh = (ey - sy) * k;
        ctx.drawImage(img, sx, sy, ex - sx, ey - sy, x0, y0, dw, dh);
        const clipped =
          box.y + box.h > view.h ||
          box.x + box.w > view.w ||
          box.y < 0 ||
          box.x < 0;
        if (clipped) {
          ctx.fillStyle = "#8a8a90";
          ctx.fillText("(cut at the view's edge)", x0 + 4, y0 + cell.h - 4);
        }
      };
      rows.forEach((r, i) => {
        const y = 28 + i * rowH;
        ctx.fillStyle = r.different ? "#f0b35a" : "#9fd39f";
        ctx.fillText(
          r.caption.length > 90 ? `${r.caption.slice(0, 89)}…` : r.caption,
          PAD,
          y + 13,
        );
        draw(M, mView, r.mock, PAD, y + CAP);
        draw(A, aView, r.app, PAD + cell.w + GAP, y + CAP);
      });
      return canvas
        .toDataURL("image/png")
        .slice("data:image/png;base64,".length);
    },
    {
      mB64: mock.png.toString("base64"),
      aB64: app.png.toString("base64"),
      mView: mock.view,
      aView: app.view,
      rows: rows.map((r) => ({ ...r })),
      title,
      cell: CELL,
    },
  );
  return Buffer.from(b64, "base64");
}
