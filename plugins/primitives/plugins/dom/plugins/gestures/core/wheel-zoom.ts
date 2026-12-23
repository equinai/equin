/** The wheel fields {@link wheelZoomFactor} reads. */
export interface WheelInput {
  readonly deltaY: number;
  readonly deltaMode: number;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
}

/** Pixels per wheel "line" when the device reports lines (`deltaMode` 1). */
const LINE_PX = 16;

/**
 * The scale multiplier for one wheel event. A trackpad pinch arrives as a wheel
 * with `ctrlKey` set (and ⌘-scroll sets `metaKey`): that zooms fast, like the
 * browser's own pinch. A plain wheel zooms too, slower, so one notch of a
 * mouse wheel is a gentle step.
 */
export function wheelZoomFactor(e: WheelInput): number {
  const dy = e.deltaMode === 1 ? e.deltaY * LINE_PX : e.deltaY;
  const rate = e.ctrlKey || e.metaKey ? 0.01 : 0.0022;
  return Math.exp(-dy * rate);
}
