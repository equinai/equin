import { dirname } from "node:path";
import { mkdir, rename } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import {
  downloadPinnedFile,
  type MirrorRemote,
} from "@plugins/infra/plugins/asset-mirror/core";

/**
 * Download one pinned file from its mirror's remote, checked against its pin
 * (`downloadPinnedFile` — the same download the lazy cache miss runs), and
 * atomically write it to `diskPath`: the parent dir is created, and the bytes
 * land via a temp file + rename so a concurrent reader never observes a
 * half-written buffer.
 *
 * Sent with this process's own fetch, not the service's client: the release
 * runner boots no server, so there is no catalogue for the client to check
 * the service against. The URL is still the mirror's, on a host its service
 * declares (`defineAssetMirror` types and checks it).
 *
 * FAIL LOUD: an upstream failure or a pin mismatch throws and nothing is
 * written; the prewarm runner aborts the release.
 */
export async function mirrorFetchToDisk(opts: {
  mirror: MirrorRemote;
  file: string;
  diskPath: string;
}): Promise<void> {
  const bytes = await downloadPinnedFile(opts.mirror, opts.file, (request) =>
    fetch(request),
  );
  await mkdir(dirname(opts.diskPath), { recursive: true });
  const tmp = `${opts.diskPath}.tmp.${randomUUID()}`;
  await Bun.write(tmp, bytes);
  await rename(tmp, opts.diskPath);
}
