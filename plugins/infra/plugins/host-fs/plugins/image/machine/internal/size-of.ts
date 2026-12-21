import { openHostFile } from "@plugins/infra/plugins/host-fs/server";
import { createSemaphore } from "@plugins/packages/plugins/semaphore/core";
import {
  resizedVersion,
  type ImageSize,
} from "@plugins/infra/plugins/paths/plugins/file-systems/core";
import type { UserPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import { isUndecodable } from "./resize";

/** Header reads are a few ms each; bounded so a big folder cannot open hundreds of files at once. */
const reads = createSemaphore(8);

/** Sizes already read, by `path|version`. Bounded: oldest dropped first. */
const MEMO_MAX = 20_000;
const memo = new Map<string, ImageSize>();

function remember(key: string, size: ImageSize): ImageSize {
  memo.delete(key);
  memo.set(key, size);
  if (memo.size > MEMO_MAX) {
    const oldest = memo.keys().next();
    if (!oldest.done) memo.delete(oldest.value);
  }
  return size;
}

/**
 * The upright size of one image (Bun.Image applies EXIF orientation before it
 * answers), or `null` when it vanished meanwhile.
 */
export async function sizeOf(path: UserPath): Promise<ImageSize | null> {
  const file = await openHostFile(path);
  if (file.kind !== "ok") return null;
  const key = `${file.path}\0${resizedVersion(file)}`;
  const known = memo.get(key);
  if (known) return known;
  return reads.run(async () => {
    try {
      const { width, height } = await new Bun.Image(
        file.onDisk ? file.path : await file.read(),
      ).metadata();
      return remember(key, { kind: "known", width, height });
    } catch (err) {
      if (isUndecodable(err)) return remember(key, { kind: "unreadable" });
      throw err;
    }
  });
}
