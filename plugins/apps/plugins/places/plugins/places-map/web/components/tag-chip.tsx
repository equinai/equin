import type { CSSProperties } from "react";
import { Badge } from "@plugins/primitives/plugins/css/plugins/badge/web";
import { Cluster } from "@plugins/primitives/plugins/css/plugins/cluster/web";
import { Inline } from "@plugins/primitives/plugins/css/plugins/inline/web";
import {
  hoverRevealGroup,
  hoverRevealTarget,
} from "@plugins/primitives/plugins/hover-reveal/web";
import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import {
  isRoleTag,
  type PlaceTag,
} from "@plugins/apps/plugins/places/plugins/places-core/core";
import {
  standaloneTagName,
  tagColor,
  tagPathLabel,
} from "@plugins/tag-tree/plugins/engine/core";
import { TagMark } from "@plugins/tag-tree/plugins/picker/web";

const closeIcon = symbol("close");
const autoIcon = symbol("auto-awesome");

/** A tinted chip's paint in its tag's colour. */
export function tagTint(color: string | null): CSSProperties | undefined {
  if (color === null) return undefined;
  return {
    background: `color-mix(in srgb, ${color} 13%, transparent)`,
    color: `color-mix(in srgb, ${color} 50%, black)`,
  };
}

/**
 * One tag as a chip: its mark, its name, its full path as the tooltip. Flags:
 * `tinted` paints it as a soft pill in the tag's own colour (the place card),
 * `auto` adds the AUTO badge (set from the place's Google type) — a ✨ mark on
 * a tinted chip — `excluded`
 * strikes it through in the destructive tone (the sidebar's "Not tagged"),
 * and `onRemove` adds a × button.
 */
export function TagChip({
  tag,
  tags,
  auto = false,
  note,
  excluded = false,
  tinted = false,
  onRemove,
}: {
  tag: PlaceTag;
  tags: readonly PlaceTag[];
  auto?: boolean;
  /** Where the tag comes from, after its path in the tooltip (default for `auto`: the Google type). */
  note?: string;
  tinted?: boolean;
  excluded?: boolean;
  onRemove?: () => void;
}) {
  const color = tinted ? tagColor(tag.id, tags) : null;
  // "Food › Restaurant › French" — the tag's place in the tree.
  const title = tagPathLabel(tag.id, tags, " › ");
  const name = standaloneTagName(tag, tags);
  const from =
    note ?? (auto && tinted ? "set from the Google place type" : undefined);
  return (
    <Badge
      variant={excluded ? "absent" : "muted"}
      shape="pill"
      tooltip={from === undefined ? title : `${title} — ${from}`}
      icon={<TagMark tag={tag} tags={tags} />}
      // The tag's colour is user data: painted through `style`.
      style={tagTint(color)}
      className={cn(tinted && hoverRevealGroup)}
    >
      {/*
       * One inline row for the name and its trailing marks: the badge's label
       * span is a nowrap text box, and an <svg> is block-level (preflight), so a
       * bare ✨ or × in it broke onto a second line.
       */}
      <Inline gap="2xs">
        <span className={cn(excluded && "line-through")}>{name}</span>
        {auto && tinted ? (
          <Icon icon={autoIcon} className="size-3 opacity-60" />
        ) : auto ? (
          <Badge
            variant="primary"
            tooltip="Set automatically from the Google place type"
          >
            AUTO
          </Badge>
        ) : null}
        {onRemove ? (
          <button
            type="button"
            aria-label={`Remove ${name}`}
            onClick={onRemove}
            className={
              tinted
                ? cn("text-current", hoverRevealTarget)
                : "text-muted-foreground hover:text-foreground"
            }
          >
            <Icon icon={closeIcon} className="size-3" />
          </button>
        ) : null}
      </Inline>
    </Badge>
  );
}

/**
 * A place's tags as chips (Been / Want to go left out — each has its own
 * column), at most `max` of them then `+n`.
 */
export function PlaceTagChips({
  tagIds,
  tags,
  max = 3,
}: {
  tagIds: readonly string[];
  tags: readonly PlaceTag[];
  max?: number;
}) {
  const byId = new Map<string, PlaceTag>(tags.map((t) => [t.id, t]));
  const shown = tagIds
    .filter((id) => !isRoleTag(id, tags))
    .map((id) => byId.get(id))
    .filter((t): t is PlaceTag => t !== undefined);
  return (
    <Cluster gap="2xs">
      {shown.slice(0, max).map((t) => (
        <TagChip key={t.id} tag={t} tags={tags} />
      ))}
      {shown.length > max ? (
        <Badge variant="muted" shape="pill">{`+${shown.length - max}`}</Badge>
      ) : null}
    </Cluster>
  );
}
