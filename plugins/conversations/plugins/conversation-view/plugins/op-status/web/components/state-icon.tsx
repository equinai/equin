import { Spinner } from "@plugins/primitives/plugins/css/plugins/spinner/web";
import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import type { ActivityState } from "../../core";
import "../internal/activity.css";

const FRAME =
  "M4 2h8M4 14h8M5 2v1.8C5 6 7.6 6.8 7.6 8S5 10 5 12.2V14M11 2v1.8C11 6 8.4 6.8 8.4 8S11 10 11 12.2V14";

/**
 * An hourglass. `over`: the wait is behind, its sand run out, and it is still.
 *
 * Three stacked drawings rather than one: a browser moves a whole `<svg>` on
 * the compositor but repaints for a part of one, and these run as long as
 * something waits.
 */
function Hourglass({ over = false }: { over?: boolean }) {
  return (
    <span
      role="img"
      aria-label={over ? "Waited" : "Waiting"}
      className="op-glass"
      data-over={over ? "" : undefined}
    >
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor">
        <path d={FRAME} strokeWidth="1.2" strokeLinecap="round" />
      </svg>
      {!over && (
        <svg viewBox="0 0 16 16" fill="currentColor" className="op-sand-top">
          <path d="M5.9 4.2h4.2L8 7.6z" />
        </svg>
      )}
      <svg viewBox="0 0 16 16" fill="currentColor" className="op-sand-low">
        <path d="M5.9 13h4.2L8 9.6z" />
      </svg>
    </span>
  );
}

/** Whether an activity runs (a turning ring) or waits (an hourglass). */
export function StateIcon({
  state,
  slow,
}: {
  state: ActivityState;
  /** Far past its usual time. */
  slow: boolean;
}) {
  if (state === "waiting") return <Hourglass />;
  return (
    <span
      role="img"
      aria-label={slow ? "Running late" : "Running"}
      className={cn("op-ring", slow ? "op-late" : "text-info")}
    >
      <Spinner shape="ring" className="size-full" />
    </span>
  );
}

/** Marks a time as a wait that is over. */
export const WaitedIcon = () => <Hourglass over />;
