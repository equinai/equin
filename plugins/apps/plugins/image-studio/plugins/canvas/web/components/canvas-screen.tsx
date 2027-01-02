import { useEffect, useRef, type ReactNode } from "react";
import { defineScriptVar } from "@plugins/primitives/plugins/css/plugins/script-var/web";
import { useSurfaceShortcuts } from "@plugins/primitives/plugins/shortcuts/web";
import { rowOrStale, useLive } from "@plugins/network/plugins/live/web";
import {
  ResourceErrorInline,
  foldResource,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import { Scroll } from "@plugins/primitives/plugins/css/plugins/scroll/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Loading } from "@plugins/primitives/plugins/loading/web";
import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { usePaneStore } from "@plugins/primitives/plugins/pane/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import type { GalleryOpenControl } from "@plugins/primitives/plugins/overlay/plugins/image-viewer/web";
import {
  generatedImages,
  imageRequests,
  type ImageComparisonId,
  type ImageRequestId,
} from "@plugins/media/plugins/image-gen/plugins/images/core";
import { GenerationSettingsSchema } from "@plugins/media/plugins/image-gen/plugins/providers/core";
import {
  useStudioThreadOf,
  useStudioThreadRoot,
  type StudioRequest,
} from "@plugins/apps/plugins/image-studio/plugins/thread/web";
import type { GeneratedImageRow, ImageRequestRow } from "../internal/types";
import { StudioGallery } from "../internal/studio-gallery";
import { formatDuration, qualityWord } from "../internal/format";
import { selectionLabel } from "../internal/pairs";
import { useStageStepInView } from "../internal/use-stage-step-in-view";
import { PairSwatch, usePairNames } from "./pair-tag";
import {
  billedWords,
  useComparisonBilled,
  useRequestBilled,
} from "../internal/use-billed";
import { StudioPicture } from "./studio-picture";
import { ThreadSide } from "./thread-side";
import { canvasPane } from "../panes";
import "./canvas-screen.css";

const arrowIcon = symbol("arrow-forward");

/** How many images share the stage: each tile sizes itself by it. */
const stageCountVar = defineScriptVar({
  name: "--studio-stage-n",
  reach: "subtree",
  why: "the stage's tiles size themselves by how many share the stage; written once on the stage, not on each tile",
});
/** A stage tile's own aspect ratio. */
const stageAspectVar = defineScriptVar({
  name: "--studio-stage-ar",
  reach: "self",
});

/** A request as the thread hooks read it. */
function studioRequestOf(row: ImageRequestRow): StudioRequest {
  return {
    id: row.id,
    prompt: row.prompt,
    model: row.model,
    settings: GenerationSettingsSchema.parse(row.settings),
    origin: row.origin,
    conversationId: row.conversationId,
  };
}

/**
 * The canvas on one request: its images large on the stage (the focused one
 * ringed; a click on another focuses it, on the focused one opens the
 * viewer), the prompt and settings under them, the thread's requests as a
 * strip of steps, and the thread itself on the right. Esc goes back to the
 * gallery. A new request the thread makes takes the stage.
 */
export function CanvasScreen({
  requestId,
  focusedId,
  viewer,
}: {
  requestId: string;
  focusedId: string | null;
  /** The image open in the viewer, held in the route's `;open`. */
  viewer: GalleryOpenControl;
}): ReactNode {
  const request = rowOrStale(useLive(imageRequests, { id: requestId }));
  useEscapeToGallery();
  if (request === undefined) return <Loading variant="spinner" />;
  const studioRequest = studioRequestOf(request);
  return (
    <StudioGallery open={viewer}>
      <div className="studio-canvas">
        <div className="studio-canvas-main">
          {request.comparisonId === null ? (
            <Stage request={request} focusedId={focusedId} />
          ) : (
            <ComparisonStage
              comparisonId={request.comparisonId}
              prompt={request.prompt}
              focusedId={focusedId}
            />
          )}
          <History request={studioRequest} />
        </div>
        <ThreadSide
          request={studioRequest}
          focusedId={focusedId}
          compared={request.comparisonId !== null}
        />
      </div>
    </StudioGallery>
  );
}

/** Esc on the canvas (outside a text field) is ← Gallery. */
function useEscapeToGallery(): void {
  const store = usePaneStore();
  useSurfaceShortcuts([
    {
      id: "image-studio.canvas.back",
      keys: "Escape",
      label: "Back to the gallery",
      group: "Image Studio",
      handler: () => store.clearRoute(),
    },
  ]);
}

function Stage({
  request,
  focusedId,
}: {
  request: ImageRequestRow;
  focusedId: string | null;
}): ReactNode {
  const images = useLive(generatedImages, {
    where: { requestId: request.id },
  });
  const setParams = canvasPane.useSetParams();
  return foldResource(images, {
    loading: () => <Loading variant="spinner" />,
    error: (error) => (
      <ResourceErrorInline
        variant="block"
        subject="the images"
        error={error}
        refetch={images.refetch}
      />
    ),
    ready: (rows) => {
      const batch = [...rows].sort((a, b) => a.index - b.index);
      const focus = batch.find((r) => r.id === focusedId) ?? batch[0];
      const multi = batch.length > 1;
      return (
        <>
          <div
            className={cn("studio-stage", multi && "studio-stage-multi")}
            style={stageCountVar.style(batch.length)}
          >
            {batch.map((row) => (
              <StageTile
                key={row.id}
                row={row}
                focused={multi && row.id === focus?.id}
                onFocus={
                  multi && row.id !== focus?.id
                    ? () => setParams({ requestId: request.id, image: row.id })
                    : undefined
                }
              />
            ))}
          </div>
          <Caption request={request} />
        </>
      );
    },
  });
}

/** A comparison's images, one lane per variant in the order sent. */
interface Lane {
  requestId: ImageRequestId;
  images: GeneratedImageRow[];
}

function lanesOf(rows: readonly GeneratedImageRow[]): Lane[] {
  const sorted = [...rows].sort(
    (a, b) =>
      (a.comparisonIndex ?? 0) - (b.comparisonIndex ?? 0) || a.index - b.index,
  );
  const lanes: Lane[] = [];
  for (const row of sorted) {
    const last = lanes.at(-1);
    if (last !== undefined && last.requestId === row.requestId)
      last.images.push(row);
    else lanes.push({ requestId: row.requestId, images: [row] });
  }
  return lanes;
}

/**
 * A comparison on the stage: one column per (model, quality) pair — its dot,
 * name and cost, its account (and maker) under them, its images. Nothing is
 * picked until the user clicks an image (`;image`): then the others dim, and
 * the thread continues from that image alone, on its own model, quality and
 * account (the route's request is the picked image's). A click on the picked
 * image opens the viewer.
 */
function ComparisonStage({
  comparisonId,
  prompt,
  focusedId,
}: {
  comparisonId: ImageComparisonId;
  prompt: string;
  focusedId: string | null;
}): ReactNode {
  const images = useLive(generatedImages, { where: { comparisonId } });
  const setParams = canvasPane.useSetParams();
  return foldResource(images, {
    loading: () => <Loading variant="spinner" />,
    error: (error) => (
      <ResourceErrorInline
        variant="block"
        subject="the comparison's images"
        error={error}
        refetch={images.refetch}
      />
    ),
    ready: (rows) => {
      const lanes = lanesOf(rows);
      const picked = rows.find((r) => r.id === focusedId) ?? null;
      const perLane = Math.max(1, ...lanes.map((l) => l.images.length));
      return (
        <>
          <div
            className={cn(
              "studio-cols",
              picked !== null && "studio-cols-picked",
            )}
            style={stageCountVar.style(lanes.length * perLane)}
          >
            {lanes.map((lane) => (
              <ComparisonColumn
                key={lane.requestId}
                lane={lane}
                picked={picked}
                onPick={(row) =>
                  setParams({ requestId: row.requestId, image: row.id })
                }
              />
            ))}
          </div>
          <ComparisonCaption
            comparisonId={comparisonId}
            prompt={prompt}
            rows={rows}
            lanes={lanes}
          />
        </>
      );
    },
  });
}

function ComparisonColumn({
  lane,
  picked,
  onPick,
}: {
  lane: Lane;
  picked: GeneratedImageRow | null;
  onPick: (row: GeneratedImageRow) => void;
}): ReactNode {
  const first = lane.images[0]!;
  const names = usePairNames(first.model, first.settings.quality);
  const cost = useRequestBilled(lane.requestId);
  const current = picked !== null && picked.requestId === lane.requestId;
  return (
    <div
      className={cn("studio-col", current && "studio-col-current")}
      role="group"
      aria-label={names.label}
    >
      <div className="studio-col-head">
        <PairSwatch index={first.comparisonIndex ?? 0} />
        <Text
          variant="label"
          tone="strong"
          className="whitespace-nowrap font-label-strong"
        >
          {names.label}
        </Text>
        <span className="studio-col-cost">{billedWords(cost) ?? ""}</span>
      </div>
      <Text variant="caption" tone="faint" className="studio-col-account">
        {[names.account, names.maker === null ? null : `by ${names.maker}`]
          .filter((x) => x !== null)
          .join(" · ")}
      </Text>
      <div className="studio-col-tiles">
        {lane.images.map((row) => (
          <StageTile
            key={row.id}
            row={row}
            focused={picked?.id === row.id}
            onFocus={
              picked?.id === row.id || row.state !== "ready"
                ? undefined
                : () => onPick(row)
            }
          />
        ))}
      </div>
    </div>
  );
}

/** Under a comparison: its prompt, how many variants and what they cost. */
function ComparisonCaption({
  comparisonId,
  prompt,
  rows,
  lanes,
}: {
  comparisonId: ImageComparisonId;
  prompt: string;
  rows: readonly GeneratedImageRow[];
  lanes: readonly Lane[];
}): ReactNode {
  const pending = rows.some((r) => r.state === "pending");
  const label = selectionLabel(
    lanes.map((l) => ({
      modelId: l.images[0]!.model,
      quality: l.images[0]!.settings.quality,
    })),
    () => "",
  );
  const cost = useComparisonBilled(comparisonId);
  return (
    <div className="studio-caption">
      <Text variant="body" tone="muted">
        {prompt}
      </Text>
      <Text variant="caption" tone="faint" className="font-mono">
        {pending
          ? "generating…"
          : [label, billedWords(cost)].filter((x) => x !== null).join(" · ")}
      </Text>
    </div>
  );
}

function StageTile({
  row,
  focused,
  onFocus,
}: {
  row: GeneratedImageRow;
  focused: boolean;
  onFocus: (() => void) | undefined;
}): ReactNode {
  const style = stageAspectVar.style(row.width / row.height);
  const focusedClass = focused ? "studio-stage-focused" : undefined;
  // Another image of the batch: a click focuses it (the thread's next turn
  // starts from it); the focused one opens the viewer.
  return onFocus === undefined ? (
    <div className={cn("studio-stage-tile", focusedClass)} style={style}>
      <StudioPicture row={row} />
    </div>
  ) : (
    <button
      type="button"
      className={cn("studio-stage-tile", focusedClass)}
      style={style}
      onClick={onFocus}
      aria-label="Focus this image"
    >
      <StudioPicture row={row} opens={false} />
    </button>
  );
}

function Caption({ request }: { request: ImageRequestRow }): ReactNode {
  const settings = GenerationSettingsSchema.parse(request.settings);
  const meta =
    request.state === "queued" || request.state === "running"
      ? "generating…"
      : [
          settings.size,
          qualityWord(settings.quality),
          request.durationMs === null
            ? null
            : formatDuration(request.durationMs),
        ]
          .filter((x) => x !== null)
          .join(" · ");
  return (
    <div className="studio-caption">
      <Text variant="body" tone="muted">
        {request.prompt}
      </Text>
      <Text variant="caption" tone="faint" className="font-mono">
        {meta}
      </Text>
    </div>
  );
}

/**
 * The thread's requests, oldest first, as steps (each its images, small); the
 * one on stage ringed. Before the thread exists it is the one request, and no
 * strip is drawn for a single step. When the thread makes a new request, it
 * takes the stage.
 */
function History({ request }: { request: StudioRequest }): ReactNode {
  const thread = useStudioThreadOf(request);
  return foldResource(thread, {
    loading: () => null,
    error: (error) => (
      <ResourceErrorInline
        variant="inline"
        subject="the thread"
        error={error}
        refetch={thread.refetch}
      />
    ),
    ready: (conversationId) =>
      conversationId === null ? null : (
        <ThreadSteps request={request} conversationId={conversationId} />
      ),
  });
}

/**
 * The steps of a thread that exists: its conversation's requests, led by
 * the request the thread was started about when that one is not among them
 * (an agent's request — D6 — is never written into its Studio thread).
 * Read from the thread, never from the request on stage, so the root stays
 * once a later step takes the stage.
 */
function ThreadSteps({
  request,
  conversationId,
}: {
  request: StudioRequest;
  conversationId: string;
}): ReactNode {
  const steps = useLive(imageRequests, {
    where: { conversationId },
    orderBy: [["createdAt", "asc"]],
  });
  const root = useStudioThreadRoot(conversationId);
  const rootId = foldResource(root, {
    loading: () => null,
    error: () => null,
    ready: (id) => id,
  });
  // Only the step's tooltip: the root's own thumbnails read its images.
  const rootPrompt = rowOrStale(useLive(imageRequests, { id: rootId }))?.prompt;
  return foldResource(root, {
    loading: () => null,
    error: (error) => (
      <ResourceErrorInline
        variant="inline"
        subject="the thread's first request"
        error={error}
        refetch={root.refetch}
      />
    ),
    ready: () =>
      foldResource(steps, {
        loading: () => null,
        error: (error) => (
          <ResourceErrorInline
            variant="inline"
            subject="the thread's requests"
            error={error}
            refetch={steps.refetch}
          />
        ),
        ready: (rows) => {
          const all: readonly Step[] =
            rootId === null || rows.some((r) => r.id === rootId)
              ? rows
              : [{ id: rootId, prompt: rootPrompt }, ...rows];
          return <Steps steps={all} current={request.id} />;
        },
      }),
  });
}

interface Step {
  id: ImageRequestId;
  /** `undefined` while the root request's own row loads. */
  prompt: string | undefined;
}

function Steps({
  steps,
  current,
}: {
  steps: readonly Step[];
  current: string;
}): ReactNode {
  const setParams = canvasPane.useSetParams();
  // The newest step, as first seen: a step added after it is the thread's
  // new request — put it on stage.
  const last = steps.at(-1)?.id;
  const seen = useRef(last);
  useEffect(() => {
    if (last !== undefined && seen.current !== last) {
      seen.current = last;
      setParams({ requestId: last, image: undefined });
    }
  }, [last, setParams]);
  if (steps.length < 2) return null;
  return <StepStrip steps={steps} current={current} />;
}

/** Two steps or more, side by side: the one on stage ringed and kept in view. */
function StepStrip({
  steps,
  current,
}: {
  steps: readonly Step[];
  current: string;
}): ReactNode {
  const setParams = canvasPane.useSetParams();
  const strip = useRef<HTMLElement>(null);
  const stageStep = useRef<HTMLDivElement>(null);
  useStageStepInView(strip, stageStep, current);
  return (
    <Scroll
      ref={strip}
      axis="x"
      className="studio-history"
      role="list"
      aria-label="History"
    >
      {steps.map((step, k) => (
        <div
          key={step.id}
          ref={step.id === current ? stageStep : undefined}
          className="studio-history-item"
          role="listitem"
        >
          {k > 0 ? (
            <Icon icon={arrowIcon} className="text-faint-foreground" />
          ) : null}
          <button
            type="button"
            title={step.prompt}
            className={cn(
              "studio-step",
              step.id === current && "studio-step-current",
            )}
            aria-current={step.id === current ? "step" : undefined}
            onClick={() => setParams({ requestId: step.id, image: undefined })}
          >
            <StepImages requestId={step.id} />
          </button>
        </div>
      ))}
    </Scroll>
  );
}

function StepImages({ requestId }: { requestId: ImageRequestId }): ReactNode {
  const images = useLive(generatedImages, { where: { requestId } });
  return foldResource(images, {
    loading: () => <span className="studio-step-image bg-muted" />,
    error: (error) => (
      <span className="studio-step-image bg-muted" title={error.message} />
    ),
    ready: (rows) => (
      <>
        {[...rows]
          .sort((a, b) => a.index - b.index)
          .map((r) => (
            <span
              key={r.id}
              className="studio-step-image"
              style={{ aspectRatio: `${r.width} / ${r.height}` }}
            >
              <StudioPicture row={r} opens={false} compact />
            </span>
          ))}
      </>
    ),
  });
}
