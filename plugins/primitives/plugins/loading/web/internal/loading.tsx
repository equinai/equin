import {
  cn,
  railCellProps,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import type { ReactNode } from "react";
import { Placeholder } from "@plugins/primitives/plugins/css/plugins/placeholder/web";
import { rigidClass } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import { Spinner } from "@plugins/primitives/plugins/css/plugins/spinner/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Grid } from "@plugins/primitives/plugins/css/plugins/grid/web";
import { useTransitionHold } from "@plugins/primitives/plugins/css/plugins/motion/web";
import { renderMode } from "@plugins/primitives/plugins/dom/plugins/render-mode/core";
import "./loading.css";

export type LoadingVariant = "text" | "spinner" | "rows" | "cards" | "block";

export interface LoadingProps {
  /** Visual shape of the loading state. Default `"text"`. */
  variant?: LoadingVariant;
  /**
   * Text shown by the `text` and `spinner` variants (default `"Loading…"`,
   * text only), and above a `rows` skeleton when given — what the load is
   * waiting on.
   */
  label?: ReactNode;
  /** Skeleton item count for `rows` (default 6) and `cards` (default 8). */
  count?: number;
  className?: string;
}

/**
 * A loading state reached a static render (`dom/render-mode`: HTML for
 * robots, written once and never hydrated). Nothing will ever replace it there,
 * so the page would ship "Loading…" as its content: the render fails instead,
 * and the static renderer names the pane and the component path.
 */
export class StaticLoadingError extends Error {
  constructor(variant: LoadingVariant, label: ReactNode) {
    const what =
      typeof label === "string" || typeof label === "number"
        ? ` ("${label}")`
        : "";
    super(
      `<Loading variant="${variant}">${what} rendered in a static render: what it waits for is not there, and a static render is never hydrated, so the loading state would ship as the page's content. Give the static render the data (the boot snapshot) or render the content without waiting.`,
    );
    this.name = "StaticLoadingError";
  }
}

/** The atomic shimmer block every skeleton variant is built from. */
function Shimmer({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-md bg-muted", className)} />;
}

/**
 * The picture of `<Loading variant="block">` alone, saying nothing about a
 * load: for content let go while it is off screen (a DataView's released
 * page), whose box is marked deferred (`DEFERRED_ATTR`, `dom/in-view`). No
 * `aria-busy`, no status role: nothing on screen waits for it.
 */
export function ShimmerBlock({ className }: { className?: string }) {
  return (
    <div className={cn("loading-delayed", className)}>
      <Shimmer className="size-full" />
    </div>
  );
}

const spinnerClass = cn("size-4", rigidClass());

/**
 * The loading mark, drawn in an app sidebar's icon rail only: one rail cell
 * holding the spinner. In the full form it is no box at all (`hidden`; the
 * rail's cell rule displays it as the cell, the way `SidebarRailRule` is
 * drawn), so the skeleton or words beside it are the full form alone. Drawn
 * alone where the full form shows nothing while loading (a DataView section
 * hidden until its rows are known): the rail still says "not known yet".
 */
export function RailLoadingMark() {
  return (
    <span
      aria-hidden
      {...railCellProps}
      className="hidden text-muted-foreground"
    >
      <Spinner className={spinnerClass} />
    </span>
  );
}

/**
 * The single entry point for the LOADING state. Orchestrates the existing
 * leaves — `text` delegates to `Placeholder`, `spinner` to `Spinner`, and the
 * skeleton variants (`rows` / `cards` / `block`) compose the shimmer atom.
 *
 * Every variant mounts invisible and fades in only after ~120ms (see
 * `loading.css`), so a fast load unmounts it before it ever paints — no flash.
 *
 * Every variant is `aria-busy`: the standard "this region is still loading",
 * which assistive tech reads and automation waits on (the agent browser's
 * recordings wait for no busy region before filming a call's result).
 *
 * A loading state is not a picture worth animating: while one is mounted it
 * holds an open view transition (`useTransitionHold` — a pane morph), so the
 * morph grows into the content once it lands, within the morph's budget,
 * rather than into a box that fills in after.
 *
 * In an app sidebar's icon rail (`rail:`, app-shell's "The icon rail") every
 * list-shaped variant (`text`, `spinner`, `rows`, `cards`) is ONE rail cell,
 * the spinner — its words kept for a screen reader, its skeleton not drawn —
 * so a list loading in a folded sidebar still reads as loading, never as
 * words or bars past the rail (which the rail's guard would file as a
 * `rail-cell-fault`). `block` is the atom: a shimmer standing in for one box
 * its caller sizes, it draws no words and keeps its caller's shape.
 *
 * In a static render it throws `StaticLoadingError`: a loading state there
 * would never be replaced.
 */
export function Loading({
  variant = "text",
  label,
  count,
  className,
}: LoadingProps): ReactNode {
  if (renderMode() === "static") throw new StaticLoadingError(variant, label);
  useTransitionHold(true);
  switch (variant) {
    case "text":
      return (
        <div
          role="status"
          aria-busy="true"
          className={cn("loading-delayed", className)}
        >
          <RailLoadingMark />
          {/* A block: a caller's label may hold blocks. */}
          <div className="rail:sr-only">
            <Placeholder>{label ?? "Loading…"}</Placeholder>
          </div>
        </div>
      );
    case "spinner":
      return (
        <Stack
          direction="row"
          gap="sm"
          align="center"
          role="status"
          aria-busy="true"
          // The spinner is the glyph: in the rail the whole state is its cell.
          {...railCellProps}
          className={cn(
            "loading-delayed part-at-row-text py-sm text-body text-muted-foreground",
            className,
          )}
        >
          <Spinner className={spinnerClass} />
          {label !== undefined && <span className="rail:sr-only">{label}</span>}
        </Stack>
      );
    case "rows":
      return (
        <Stack
          role="status"
          aria-busy="true"
          aria-label="Loading"
          gap="sm"
          className={cn("loading-delayed part-at-text py-sm", className)}
        >
          <RailLoadingMark />
          {label !== undefined && (
            <div className="rail:sr-only">
              <Placeholder>{label}</Placeholder>
            </div>
          )}
          {Array.from({ length: count ?? 6 }, (_, i) => (
            <Shimmer key={i} className="h-8 w-full rail:hidden" />
          ))}
        </Stack>
      );
    case "cards":
      return (
        <div
          role="status"
          aria-busy="true"
          aria-label="Loading"
          className={cn("loading-delayed part-at-text py-sm", className)}
        >
          <RailLoadingMark />
          <Grid minCellWidth="200px" gap="lg" className="rail:hidden">
            {Array.from({ length: count ?? 8 }, (_, i) => (
              <Stack key={i} gap="sm">
                <Shimmer className="aspect-video w-full" />
                <Shimmer className="h-4 w-3/5" />
              </Stack>
            ))}
          </Grid>
        </div>
      );
    case "block":
      return (
        <div
          role="status"
          aria-busy="true"
          aria-label="Loading"
          className={cn("loading-delayed", className)}
        >
          <Shimmer className="size-full" />
        </div>
      );
  }
}
