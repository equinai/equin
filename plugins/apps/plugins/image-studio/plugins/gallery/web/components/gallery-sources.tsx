import type { ReactNode } from "react";
import {
  coverRevealClass,
  defineDataView,
  fieldOverrides,
  liveDataSource,
  type DataViewLiveSourceProps,
} from "@plugins/primitives/plugins/data-view/web";
import type { MasonryViewOptions } from "@plugins/primitives/plugins/data-view/plugins/masonry/core";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import {
  generatedImages,
  type ImageComparisonId,
} from "@plugins/media/plugins/image-gen/plugins/images/core";
import {
  ModelMark,
  PairSwatch,
  PairTag,
  StudioPicture,
  selectionLabel,
  useModelLabel,
  billedWords,
  useComparisonBilled,
  usePairNames,
  useRequestBilled,
  type GeneratedImageRow,
} from "@plugins/apps/plugins/image-studio/plugins/canvas/web";
import { ImageTileActions, type GalleryHostProps } from "../slots";
import type { ImageFeedOptions } from "./feed-view";
import { MakeEmptyState } from "./suggestions";

/** The gallery's one surface: its views are `config/apps/image-studio/gallery/image-studio.gallery.jsonc`. */
export const GALLERY_VIEW = defineDataView("image-studio.gallery");

const agentIcon = symbol("auto-awesome");

/**
 * Every generated image as a live window — the gallery's one source: sort,
 * filter and the prompt search run in SQL, a new image (pending first, then
 * made) reaches the window through the images' change feed. Its views are
 * filters over it (`origin` for Mine / From agents, `trashed` for the Trash):
 * a view whose filter names no `trashed` lists the images not in the trash.
 */
export const imagesSource = liveDataSource(generatedImages, {
  surface: GALLERY_VIEW,
  searchable: ["prompt"],
  unscoped: {
    reason:
      "image records declare no custom-column scope: a gallery is pictures, its columns are the image's own",
  },
});

const overrides = fieldOverrides(generatedImages, {
  prompt: { primary: true },
});

/**
 * A tile: the picture, its top-left corner while tiles are big enough for
 * it (an agent's mark, then the model's, "🍌 3", with the Grid tile's cover
 * hover look; the Feed's tiles have none, so there it shows on touch only),
 * and — for a comparison's picture in the Grid — its (model, quality) pair on
 * its bottom-left corner.
 */
function renderTile(
  row: unknown,
  stage: "full" | "dense" | "sheet",
  pairTag: boolean,
): ReactNode {
  const image = row as GeneratedImageRow;
  return (
    <>
      <StudioPicture row={image} compact={stage !== "full"} />
      {stage !== "sheet" ? (
        <span className="studio-tile-corner">
          {image.origin === "agent" ? (
            <span className="studio-agent-badge" title="Made by an agent">
              {/* The mockup's `.badge .ms`: a 14px glyph in the 22px badge. */}
              <Icon icon={agentIcon} className="size-3.5" />
            </span>
          ) : null}
          <span className={coverRevealClass}>
            <ModelMark modelId={image.model} quality={image.settings.quality} />
          </span>
        </span>
      ) : null}
      {pairTag && stage === "full" && image.comparisonId !== null ? (
        <PairTag
          modelId={image.model}
          quality={image.settings.quality}
          index={image.comparisonIndex ?? 0}
        />
      ) : null}
    </>
  );
}

const masonry: MasonryViewOptions = {
  size: { width: "width", height: "height" },
  renderTile: (row, { stage }) => renderTile(row, stage, true),
};

/**
 * The Feed: a request's images are one batch, a comparison's (every
 * variant's) one card with a lane per variant, in the order sent.
 */
const feed: ImageFeedOptions = {
  batchOf: (row) => {
    const image = row as GeneratedImageRow;
    return image.comparisonId ?? image.requestId;
  },
  aspectOf: (row) => {
    const { width, height } = row as GeneratedImageRow;
    return width / height;
  },
  renderTile: (row) => renderTile(row, "full", false),
  renderHeader: (rows) => {
    const images = rows as readonly GeneratedImageRow[];
    const first = images[0]!;
    return first.comparisonId === null ? (
      <BatchHeader first={first} />
    ) : (
      <ComparisonHeader comparisonId={first.comparisonId} images={images} />
    );
  },
  compareInBatch: (a, b) => {
    const x = a as GeneratedImageRow;
    const y = b as GeneratedImageRow;
    return (
      (x.comparisonIndex ?? 0) - (y.comparisonIndex ?? 0) || x.index - y.index
    );
  },
  laneOf: (row) => {
    const image = row as GeneratedImageRow;
    return image.comparisonId === null ? null : image.requestId;
  },
  renderLaneHeader: (rows) => (
    <LaneHeader images={rows as readonly GeneratedImageRow[]} />
  ),
};

/** Over a comparison card: the prompt, then how many variants, images each and what it cost. */
function ComparisonHeader({
  comparisonId,
  images,
}: {
  comparisonId: ImageComparisonId;
  images: readonly GeneratedImageRow[];
}): ReactNode {
  const first = images[0]!;
  const lanes = [...new Map(images.map((i) => [i.requestId, i])).values()];
  const label = selectionLabel(
    lanes.map((i) => ({ modelId: i.model, quality: i.settings.quality })),
    () => "",
  );
  const perLane = Math.max(
    ...lanes.map(
      (l) => images.filter((i) => i.requestId === l.requestId).length,
    ),
  );
  const cost = useComparisonBilled(comparisonId);
  const pending = images.some((i) => i.state === "pending");
  return (
    <div className="studio-feed-head">
      <Fill>
        <Text variant="body">{first.prompt}</Text>
      </Fill>
      <Text
        variant="caption"
        tone="faint"
        className="font-mono whitespace-nowrap"
      >
        {first.origin === "agent" ? "agent · " : ""}
        {label} · {perLane} each · {first.settings.size}
        {billedWords(cost) === null ? "" : ` · ${billedWords(cost)}`}
        {pending ? " · generating…" : ""}
      </Text>
    </div>
  );
}

/** Over a comparison lane: its pair's dot and name, its account, what it cost. */
function LaneHeader({
  images,
}: {
  images: readonly GeneratedImageRow[];
}): ReactNode {
  const first = images[0]!;
  const names = usePairNames(first.model, first.settings.quality);
  const cost = useRequestBilled(first.requestId);
  return (
    <div className="studio-feed-lane-head">
      <PairSwatch index={first.comparisonIndex ?? 0} />
      <Text variant="caption" className="truncate">
        {names.label}
      </Text>
      {names.account === null ? null : (
        <Text variant="caption" tone="faint" className="whitespace-nowrap">
          {names.account}
        </Text>
      )}
      <Fill />
      {billedWords(cost) === null ? null : (
        <Text variant="caption" tone="faint" className="font-mono">
          {billedWords(cost)}
        </Text>
      )}
    </div>
  );
}

/** Over a Feed batch: the request's prompt, then its model and size. */
function BatchHeader({ first }: { first: GeneratedImageRow }): ReactNode {
  const model = useModelLabel(first.model);
  return (
    <div className="studio-feed-head">
      <Fill>
        <Text variant="body">{first.prompt}</Text>
      </Fill>
      <Text
        variant="caption"
        tone="faint"
        className="font-mono whitespace-nowrap"
      >
        {first.origin === "agent" ? "agent · " : ""}
        {model} · {first.settings.size}
        {first.state === "pending" ? " · generating…" : ""}
      </Text>
    </div>
  );
}

/**
 * Each preset view's own empty words (config `image-studio.gallery.jsonc`);
 * a view the user made falls back to the generic narrowed state.
 */
function emptyStateOf({ viewId }: { viewId: string }): ReactNode {
  switch (viewId) {
    case "all":
    case "mine":
      return <MakeEmptyState />;
    case "agents":
      return "No image from an agent yet. An agent makes one with its image tool, and it lands here.";
    case "trash":
      return "The trash is empty. An image moved to the trash waits here for 30 days before it is deleted for good.";
    default:
      return undefined;
  }
}

/**
 * The gallery's one source: every image, the views narrowing it. A trashed
 * tile carries Restore and Delete permanently, a live one Iterate, Remix, Use
 * as reference and Move to trash — one action set, each action answering by
 * its row.
 */
export function ImagesSource({
  source,
  render,
}: DataViewLiveSourceProps<GalleryHostProps, typeof imagesSource>) {
  return render<GeneratedImageRow>({
    source,
    overrides,
    itemActions: ImageTileActions,
    viewOptions: { masonry, "image-feed": feed },
    emptyState: emptyStateOf,
    // The zoom as a slider in the toolbar itself (the setting's inline
    // form), after Filter and Sort, then Grid / Feed (the gallery's own
    // setting, inline too).
    promotedSettings: ["data-view.masonry-zoom"],
    // Room under the last tiles for the floating prompt bar.
    footnote: <div className="studio-dock-room" aria-hidden />,
  });
}
