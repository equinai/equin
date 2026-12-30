import type { ReactNode } from "react";
import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { Center } from "@plugins/primitives/plugins/css/plugins/center/web";
import { rigidClass } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import { youtubeThumbnailUrl } from "@plugins/integrations/plugins/youtube/core";

// The leading marks of the search's rows and pills: a song's still, an
// artist's round picture, a tag's glyph tile.

/** A song's still (its video's thumbnail), or its glyph when it has none. */
export function SongMark({
  youtubeId,
}: {
  youtubeId: string | null;
}): ReactNode {
  if (youtubeId === null) {
    return (
      <Center axis="both" className="aspect-video w-full rounded-sm bg-muted">
        <Icon icon={symbol("music-note")} className="text-muted-foreground" />
      </Center>
    );
  }
  return (
    <img
      src={youtubeThumbnailUrl(youtubeId, "mq")}
      alt=""
      loading="lazy"
      className="aspect-video w-full rounded-sm object-cover"
    />
  );
}

/** An artist's picture (its latest playable still), round. */
export function ArtistMark({ cover }: { cover: string | null }): ReactNode {
  if (cover === null) {
    return (
      <Center
        axis="both"
        className={cn("size-8 rounded-full bg-muted", rigidClass())}
      >
        <Icon icon={symbol("person")} className="text-muted-foreground" />
      </Center>
    );
  }
  return (
    <img
      src={youtubeThumbnailUrl(cover, "default")}
      alt=""
      loading="lazy"
      className={cn("size-8 rounded-full object-cover", rigidClass())}
    />
  );
}

/** A tag's mark: its glyph on a tile. */
export function TagMark(): ReactNode {
  return (
    <Center
      axis="both"
      className={cn("size-7.5 rounded-md bg-muted", rigidClass())}
    >
      <Icon icon={symbol("sell")} className="text-muted-foreground" />
    </Center>
  );
}
