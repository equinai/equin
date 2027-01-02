import { useCurrentKey } from "@plugins/apps/plugins/sonata/plugins/session/web";

/**
 * Current-key chip — a screen-anchored HUD pill over the piano roll showing the
 * key in force at the playhead, tracked live as the transport advances.
 */
export function KeyChip() {
  const current = useCurrentKey();
  if (!current) return null; // keyless score → no chip.

  return (
    // eslint-disable-next-line text/no-adhoc-typography -- compact HUD pill: leading must stay 1 so the chip stays slim; size via the text-2xs sub-scale, matching the chord overlay
    <div className="pointer-events-none rounded-full border border-border/60 bg-background/90 px-sm py-xs text-2xs font-semibold leading-none text-foreground shadow-sm backdrop-blur-sm">
      <span className="text-muted-foreground">Key </span>
      {current.tonic}{" "}
      <span className="text-muted-foreground">
        {current.mode === "major" ? "maj" : "min"}
      </span>
    </div>
  );
}
