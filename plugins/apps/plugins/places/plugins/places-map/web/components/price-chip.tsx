import type { CSSProperties, ReactNode } from "react";
import { Badge } from "@plugins/primitives/plugins/css/plugins/badge/web";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import {
  googlePrice,
  PRICE_LEVELS,
  type Place,
  type PlaceTag,
  type PriceLevel,
  type SmartOverridesPatch,
} from "@plugins/apps/plugins/places/plugins/places-core/core";
import { tagColor } from "@plugins/tag-tree/plugins/engine/core";
import { TagMark } from "@plugins/tag-tree/plugins/picker/web";
import { tagTint } from "./tag-chip";

const autoIcon = symbol("auto-awesome");

type PriceChoice = NonNullable<SmartOverridesPatch["price"]>;

/** A level as its tag is named ("€€"), whatever the user renamed it to. */
function levelName(level: PriceLevel | null, tags: readonly PlaceTag[]) {
  if (level === null) return "no price";
  return (
    tags.find((t) => t.smart === `price-${level}`)?.name ?? "€".repeat(level)
  );
}

interface PriceProps {
  place: Place;
  tags: readonly PlaceTag[];
  onSet: (price: PriceChoice) => Promise<unknown>;
}

/**
 * The place's price as a chip that opens its choices: Google's (✨ while the
 * place follows it), one of the four levels, or none. Its tooltip says who set
 * it, and what Google says when that is the user.
 */
export function PriceChip({
  tag,
  ...props
}: PriceProps & { tag: PlaceTag }): ReactNode {
  const auto = props.place.smartOverrides.price === undefined;
  return (
    <PriceMenu
      {...props}
      name={tag.name}
      icon={<TagMark tag={tag} tags={props.tags} />}
      style={tagTint(tagColor(tag.id, props.tags))}
      trailing={
        auto ? (
          <Icon icon={autoIcon} className="size-3 opacity-60" />
        ) : undefined
      }
    />
  );
}

/** The user said the place has no price: the chip that takes it back. */
export function NoPriceChip(props: PriceProps): ReactNode {
  return <PriceMenu {...props} name="No price" />;
}

function PriceMenu({
  place,
  tags,
  onSet,
  name,
  ...chip
}: PriceProps & { name: string } & {
  icon?: ReactNode;
  trailing?: ReactNode;
  style?: CSSProperties;
}): ReactNode {
  const own = place.smartOverrides.price;
  const google = levelName(googlePrice(place), tags);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Badge
            as="button"
            type="button"
            shape="pill"
            aria-label={`Price: ${name}`}
            tooltip={
              own === undefined
                ? "Price — set from Google"
                : `Set by you. Google says ${google}`
            }
            {...chip}
          >
            {name}
          </Badge>
        }
      />
      <DropdownMenuContent align="start">
        <DropdownMenuRadioGroup
          value={own ?? "auto"}
          onValueChange={(price: PriceChoice) => void onSet(price)}
        >
          <DropdownMenuRadioItem value="auto">
            {`Automatic (Google: ${google})`}
          </DropdownMenuRadioItem>
          {PRICE_LEVELS.map((level) => (
            <DropdownMenuRadioItem key={level} value={level}>
              {levelName(level, tags)}
            </DropdownMenuRadioItem>
          ))}
          <DropdownMenuRadioItem value="none">No price</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
