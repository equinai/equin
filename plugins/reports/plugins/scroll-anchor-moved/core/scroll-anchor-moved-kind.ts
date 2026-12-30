import { z } from "zod";
import { cappedList } from "@plugins/packages/plugins/list-bound/core";

// What the collector knows of one element, read with ui-context's
// `collectMeta` while it is live.
const ElementInfoSchema = z.object({
  // e.g. "button — Open message".
  element: z.string(),
  // Composition lineage outer→inner: which plugin / slot / pane it is in.
  path: z.string().optional(),
  source: z.string().optional(),
  owner: z.string().optional(),
  selector: z.string().optional(),
});

// One frame of the watched press (auto-scroll's `PressFrame`): only frames
// that differ from the one before are recorded.
const FrameSchema = z.object({
  // ms since the press.
  t: z.number(),
  // The pressed element's LAYOUT top in the scroller's viewport (offsetTops
  // less scrollTop: no transform counts). Only its change is meaningful.
  top: z.number(),
  // Its drawn top relative to the scroller's box.
  visualTop: z.number(),
  // Where the scroller's box is: its layout top in the page or its fixed
  // layer, and its drawn top on screen. What is judged is the element's place on screen: `top` +
  // `viewLayoutTop`, `visualTop` + `viewTop`. Absent from reports filed
  // before 2026-12-31, which measured in the scroller alone.
  viewLayoutTop: z.number().optional(),
  viewTop: z.number().optional(),
  scrollTop: z.number(),
  scrollHeight: z.number(),
  clientHeight: z.number(),
  // The scroller's drawn (fractional) height.
  height: z.number(),
  // The scroller's inline `overflow-anchor` ("" = not set).
  overflowAnchor: z.string(),
});
export type ScrollAnchorMovedFrame = z.infer<typeof FrameSchema>;

// auto-scroll's MAX_FRAMES (`internal/pressed-watch.ts`).
export const SCROLL_ANCHOR_MOVED_FRAMES_MAX = 240;

// The scroll-anchor-moved payload: the element the reader pressed moved on
// screen, with no scroll input from them, before the motion the press
// started settled.
export const ScrollAnchorMovedPayloadSchema = z.object({
  scroller: ElementInfoSchema,
  pressed: ElementInfoSchema,
  // Signed px (positive: moved down), at its furthest and where it ended:
  // only what the scroller could have prevented with the scroll it had left
  // (auto-scroll's `avoidableMoves`). The frames carry the whole move.
  peakBy: z.number(),
  peakAt: z.number(),
  finalBy: z.number(),
  devicePixelRatio: z.number(),
  releasedAt: z.number().nullable(),
  ended: z.enum(["settled", "capped"]),
  framesWatched: z.number(),
  truncated: z.boolean(),
  frames: cappedList(FrameSchema, { max: SCROLL_ANCHOR_MOVED_FRAMES_MAX }),
  message: z.string(),
});
export type ScrollAnchorMovedPayload = z.infer<
  typeof ScrollAnchorMovedPayloadSchema
>;

// Where an element is: its owner, else its source line, else its lineage,
// else its tag and role alone — never its accessible name, which differs
// row by row ("button — Open message from …") and would split one defect
// into a report per row.
export function scrollAnchorMovedPlace(
  info: z.infer<typeof ElementInfoSchema>,
): string {
  return (
    info.owner ??
    info.source ??
    info.path ??
    info.element.split(" — ")[0] ??
    info.element
  );
}

// Fingerprint = sha256(the scroller's place), first 16 hex. A fault is
// judged only when the scroller's offset or its box moved (auto-scroll's
// `scrollerMoved`): the defect is that scroller's writer, or what pushed its
// box with nothing scrolled to make up for it, whatever was pressed. The pressed element is no part of it — its owner names the JSX
// line of the part pressed, so every row and every part of a row (Mail's
// Inbox: BundleRow :137 and :138, ParcelRow :163 and :167, TripRow) split
// one defect into a report each (report-1797534869-il31a2 and four more in
// 30 s). How far it moved varies from one press to the next too.
export async function scrollAnchorMovedFingerprint(
  data: ScrollAnchorMovedPayload,
): Promise<string> {
  return sha256Hex(scrollAnchorMovedPlace(data.scroller)).then((h) =>
    h.slice(0, 16),
  );
}

async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(input),
  );
  let out = "";
  for (const b of new Uint8Array(buf)) out += b.toString(16).padStart(2, "0");
  return out;
}
