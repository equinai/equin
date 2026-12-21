import { locationForPath } from "@plugins/primitives/plugins/file-viewer/core";
import { fileUrl } from "@plugins/infra/plugins/paths/plugins/file-systems/core";
import { transcriptImage } from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/core";
import type { AssetPath } from "@plugins/infra/plugins/endpoints/core";
import type { TranscriptImage } from "@plugins/conversations/plugins/transcript-source/core";

/**
 * Where the picture a Read call opened is loaded from: the copy the transcript
 * holds (the bytes the tool handed the model, `result.images`) whenever it has
 * one — so the picture outlives the file, a screenshot in a scratch dir swept
 * since included (report-1797870810-8lqwgp). Only a result without one (a
 * transcript restored from a backup, whose tool images were left out) reads
 * the file: from the checkout for a path inside the worktree, else the
 * computer's disk — and a file gone since draws the missing-image box.
 */
export function readImageAsset({
  worktree,
  worktreePath,
  filePath,
  image,
}: {
  worktree: string;
  worktreePath: string;
  filePath: string;
  image: TranscriptImage | undefined;
}): AssetPath {
  if (image !== undefined) return transcriptImage(image.key);
  return fileUrl(locationForPath(worktree, filePath, { root: worktreePath }));
}
