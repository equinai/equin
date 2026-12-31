import { useLayoutEffect, useRef, type ReactNode } from "react";
import { youtubeThumbnailUrl } from "@plugins/integrations/plugins/youtube/core";
import { Clip } from "@plugins/primitives/plugins/css/plugins/clip/web";
import { Center } from "@plugins/primitives/plugins/css/plugins/center/web";
import {
  Layer,
  layerClasses,
} from "@plugins/primitives/plugins/css/plugins/layer/web";
import { rigidClass } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { canMoveStage, usePagePlayer } from "../internal/store";

/**
 * The player bar's picture, 16:9: the song's thumbnail, and — on the page
 * playing it, once asked — the video itself, in the thumbnail's place. Asking
 * grows the box (and so the bar) from thumbnail to video size, animated, the
 * thumbnail fading out over the video; asking again shrinks it back. The
 * player's stage is moved into the box while the video shows and back to its
 * parking spot after (before React detaches the box, so the iframe is never
 * out of the document) — never reloaded.
 */
export function VideoSlot({
  youtubeId,
  expanded,
  onToggle,
}: {
  /** The thumbnail's video; null shows an empty box. */
  youtubeId: string | null;
  /** The video shows. */
  expanded: boolean;
  /** Toggle the video; null where it does not play (nothing to show). */
  onToggle: (() => void) | null;
}): ReactNode {
  return (
    <Clip
      className={cn(
        rigidClass(),
        "relative aspect-video rounded-md bg-muted",
        "transition-[width,border-radius] duration-[360ms] ease-[cubic-bezier(.2,.8,.2,1)] motion-reduce:transition-none",
        expanded ? "w-[min(360px,26vw)] rounded-lg bg-black" : "w-22",
      )}
    >
      {expanded ? (
        canMoveStage ? (
          <StageViewport />
        ) : (
          <Center className={layerClasses()}>
            <Text variant="caption" tone="muted">
              This browser cannot show the playing video here (no
              Element.moveBefore); it plays on, unseen.
            </Text>
          </Center>
        )
      ) : null}
      <button
        type="button"
        className={layerClasses()}
        aria-label={expanded ? "Hide the video" : "Show the video"}
        disabled={onToggle === null}
        onClick={onToggle ?? undefined}
      >
        {youtubeId !== null ? (
          <img
            src={youtubeThumbnailUrl(youtubeId, "mq")}
            alt=""
            className={cn(
              "size-full object-cover transition-opacity duration-300 motion-reduce:transition-none",
              expanded ? "opacity-0" : "opacity-100",
            )}
          />
        ) : null}
      </button>
    </Clip>
  );
}

function StageViewport(): ReactNode {
  const ref = useRef<HTMLElement>(null);
  const player = usePagePlayer();
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) throw new Error("VideoSlot: element missing");
    player.placeStage(el);
    return () => player.placeStage(player.parking());
  }, [player]);
  return <Layer ref={ref} />;
}
