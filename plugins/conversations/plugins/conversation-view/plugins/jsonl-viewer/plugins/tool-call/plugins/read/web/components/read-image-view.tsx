import { AssetThumbnail } from "@plugins/primitives/plugins/overlay/plugins/image-viewer/web";
import type { TranscriptImage } from "@plugins/conversations/plugins/transcript-source/core";
import { readImageAsset } from "./read-image-asset";

/** The picture a Read call opened (see {@link readImageAsset}). */
export function ReadImageView({
  worktree,
  worktreePath,
  filePath,
  image,
  size,
}: {
  worktree: string;
  /** The worktree's absolute root, so an absolute path inside it reads from git. */
  worktreePath: string;
  filePath: string;
  /** The result's own image (`result.images[0]`), when the transcript kept it. */
  image: TranscriptImage | undefined;
  /** The picture's natural size, as the result read it — its box is held
   *  before the bytes load. */
  size?: { width: number; height: number };
}) {
  const asset = readImageAsset({ worktree, worktreePath, filePath, image });
  const name = filePath.slice(filePath.lastIndexOf("/") + 1);

  return (
    <AssetThumbnail
      asset={asset}
      image={{ name, sourceLabel: "Read", ...size }}
    />
  );
}
