import { useRevealOnActive } from "@plugins/primitives/plugins/dom/plugins/scroll-reveal/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { Rigid } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import {
  track,
  useReachEvent,
} from "@plugins/apps/plugins/deploy/plugins/analytics/plugins/collect/web";
import { siteFeedMediaAsset } from "@plugins/apps/plugins/deploy/plugins/site-feeds/plugins/box/web";
import { TipCard, TipDate } from "./tip-card";
import { TipActions } from "./tip-actions";
import type { TipEntry } from "./tips-order";
import "./tips.css";

/**
 * The tips one under another, each whole: its date in a gutter on the left
 * (on the title's baseline, following the tip down as it scrolls), the tip
 * on the right. Below 760px the gutter goes and the tip shows its own date.
 */
export function TipsList({
  tips,
  focused,
}: {
  tips: readonly TipEntry[];
  /** The tip the page was opened on (its permalink): scrolled to, its title flashed. */
  focused: string | undefined;
}) {
  return (
    <div className="website-tips-list">
      {tips.map((entry) => (
        <TipsListItem
          key={entry.id}
          entry={entry}
          focused={entry.id === focused}
        />
      ))}
    </div>
  );
}

/**
 * One tip in the list, measured: `tip_seen` once per visit when it reaches the
 * upper half of the screen (read, not scrolled past), `tip_media_open` when
 * one of its screenshots is opened.
 */
function TipsListItem({
  entry,
  focused,
}: {
  entry: TipEntry;
  focused: boolean;
}) {
  const seen = useReachEvent<HTMLDivElement>("tip_seen", { tip: entry.id });
  const reveal = useRevealOnActive(focused, {
    revealOnMount: true,
    block: "start",
  });
  const publishedAt = new Date(entry.publishedAt);
  return (
    <Stack
      as="article"
      direction="row"
      gap="none"
      align="baseline"
      ref={reveal}
      className={cn("website-tips-item", focused && "is-focused")}
    >
      <Rigid className="website-tips-gutter">
        <p>
          <TipDate publishedAt={publishedAt} />
        </p>
      </Rigid>
      <Fill>
        <TipCard
          ref={seen}
          values={entry.values}
          publishedAt={publishedAt}
          mediaAsset={(media) =>
            siteFeedMediaAsset(entry.id, media.attachmentId)
          }
          onMediaOpen={() => track("tip_media_open", { tip: entry.id })}
          footer={<TipActions tip={entry.id} />}
        />
      </Fill>
    </Stack>
  );
}
