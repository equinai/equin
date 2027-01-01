import { Badge } from "@plugins/primitives/plugins/css/plugins/badge/web";
import { Center } from "@plugins/primitives/plugins/css/plugins/center/web";
import { clipClasses } from "@plugins/primitives/plugins/css/plugins/clip/web";
import { Cluster } from "@plugins/primitives/plugins/css/plugins/cluster/web";
import { Pin } from "@plugins/primitives/plugins/css/plugins/pin/web";
import { Layer } from "@plugins/primitives/plugins/css/plugins/layer/web";
import { Icon } from "@plugins/ui/plugins/icons/web";
import { placeThumbnailAsset } from "@plugins/apps/plugins/places/plugins/place-details/core";
import { usePhotoSrc } from "../internal/photo-src";
import { useState, type ReactNode } from "react";
import type { ClassName } from "@plugins/primitives/plugins/css/plugins/ui-kit/core";
import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { rigidClass } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import type { PlaceVisual } from "../internal/place-visual";
import { paleTint, washInk } from "../internal/pin-paint";

/**
 * A place's icon on a disc of its main colour — a list row's leading glyph.
 * Like the pin, a place not marked Want to go is pale: the pale tint, the
 * icon in the darkened main colour. `badge` is the small rimmed disc that lies
 * on a photo's corner.
 */
export function PlaceGlyph({
  visual,
  size = "row",
}: {
  visual: PlaceVisual;
  size?: "row" | "badge";
}) {
  const badge = size === "badge";
  const pale = !visual.want;
  return (
    <Center
      as="span"
      className={cn(
        "rounded-full",
        badge ? "size-4 border border-background" : "size-6",
      )}
      style={{
        backgroundColor: pale ? paleTint(visual.mainColor) : visual.mainColor,
      }}
    >
      <Icon
        icon={visual.icon}
        active
        className={badge ? "size-2.5" : "size-4"}
        style={{ color: pale ? washInk(visual.mainColor) : "white" }}
      />
    </Center>
  );
}

/** A place's colours as a pale wash: its one colour, or a diagonal blend. */
function washBackground(
  visual: Pick<PlaceVisual, "colors" | "mainColor">,
): string {
  return visual.colors.length > 1
    ? `linear-gradient(135deg, ${visual.colors.map(paleTint).join(", ")})`
    : paleTint(visual.mainColor);
}

/**
 * Google's first photo of a place, or its `photo`th (a thumbnail the server
 * fetches once and keeps), over its colours as a pale wash (a diagonal blend for several) with
 * its icon in the darkened main colour — the wash shows while the photo
 * loads, and stays for a custom place (`googlePlaceId: null`) or one Google
 * has no photo of. Fills its box; `children` overlay it, and `onPhoto` too, but
 * only once the photo is drawn (what the wash already says by itself).
 */
export function PlacePhotoWash({
  visual,
  googlePlaceId,
  photo = 0,
  iconClassName,
  onPhoto,
  children,
}: {
  visual: Pick<PlaceVisual, "colors" | "mainColor" | "icon">;
  googlePlaceId: string | null;
  /** Which of Google's photos of it (default its first). */
  photo?: number;
  /** The watermark icon's size (a cover's, a thumbnail's). */
  iconClassName: ClassName;
  /** Overlays the photo, and is absent while the wash is the picture. */
  onPhoto?: ReactNode;
  children?: ReactNode;
}) {
  // 404 (no photo) or 503 (Maps not set up), or no photo here at all (a host
  // without the computer): the wash is the picture.
  const [noPhoto, setNoPhoto] = useState(false);
  const background = washBackground(visual);
  return (
    <Center className="relative size-full" style={{ background }}>
      <Icon
        icon={visual.icon}
        active
        className={iconClassName}
        style={{ color: washInk(visual.mainColor) }}
      />
      {googlePlaceId !== null && !noPhoto ? (
        <PlaceThumbnail
          googlePlaceId={googlePlaceId}
          photo={photo}
          onError={() => setNoPhoto(true)}
          overlay={onPhoto}
        />
      ) : null}
      {children}
    </Center>
  );
}

/** Google's `photo`th photo of a place, once it is loadable here (else the wash shows). */
function PlaceThumbnail({
  googlePlaceId,
  photo,
  onError,
  overlay,
}: {
  googlePlaceId: string;
  photo: number;
  onError: () => void;
  /** Drawn over the photo once it has loaded. */
  overlay: ReactNode;
}) {
  const [loaded, setLoaded] = useState(false);
  const src = usePhotoSrc(placeThumbnailAsset(googlePlaceId, photo));
  if (src === null) return null;
  return (
    <>
      <Layer decorative>
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          className="size-full object-cover"
          onLoad={() => setLoaded(true)}
          onError={onError}
        />
      </Layer>
      {loaded ? overlay : null}
    </>
  );
}

/**
 * A place's gallery cover: its {@link PlacePhotoWash} with the icon large,
 * and a pill in the corner for each of Want to go and Been it carries (both,
 * one or none).
 */
export function PlaceCover({
  visual,
  googlePlaceId,
}: {
  visual: PlaceVisual;
  googlePlaceId: string | null;
}) {
  return (
    <PlacePhotoWash
      visual={visual}
      googlePlaceId={googlePlaceId}
      iconClassName={cn("size-10")}
    >
      {visual.want || visual.been ? (
        <Pin to="top-right" offset="sm">
          <PlaceStatusBadges want={visual.want} been={visual.been} />
        </Pin>
      ) : null}
    </PlacePhotoWash>
  );
}

/** Want to go and Been as their pills, in a row (both, one or none) — a
 *  place's cover, and its status in the side panel's list. */
export function PlaceStatusBadges({
  want,
  been,
}: {
  want: boolean;
  been: boolean;
}) {
  if (!want && !been) return null;
  return (
    <Cluster gap="2xs">
      {want ? (
        <Badge variant="muted" shape="pill">
          Want to go
        </Badge>
      ) : null}
      {been ? (
        <Badge variant="success" shape="pill">
          ✓ Been
        </Badge>
      ) : null}
    </Cluster>
  );
}

/**
 * A place's picture on a rounded square — the side panel list's leading tile:
 * its {@link PlacePhotoWash} small, so the same kept thumbnail as its gallery
 * cover, asked for only as the row nears the screen. Once the photo covers the
 * wash's icon, the icon moves to a badge on its corner.
 */
export function PlaceTile({
  visual,
  googlePlaceId,
}: {
  visual: PlaceVisual;
  googlePlaceId: string | null;
}) {
  return (
    <div
      // A rigid leaf: the tile keeps its size however long the row's text.
      className={cn(
        "size-10 rounded-lg",
        clipClasses({ axis: "both", fill: false }),
        rigidClass(),
      )}
    >
      <PlacePhotoWash
        visual={visual}
        googlePlaceId={googlePlaceId}
        iconClassName={cn("size-5")}
        onPhoto={
          <Pin to="bottom-right" offset="2xs" decorative>
            <PlaceGlyph visual={visual} size="badge" />
          </Pin>
        }
      />
    </div>
  );
}
