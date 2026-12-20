import { createHash } from "node:crypto";
import { open, rename, rm, utimes } from "node:fs/promises";
import { HttpError } from "@plugins/infra/plugins/endpoints/server";
import {
  implementMachine,
  machineHandler,
} from "@plugins/infra/plugins/endpoints/machine";
import {
  contentDisposition,
  rangedBlobResponse,
} from "@plugins/infra/plugins/endpoints/core";
import { wallNow } from "@plugins/packages/plugins/deadline/core";
import { stat } from "@plugins/packages/plugins/timed-fs/core";
import { runTracked } from "@plugins/infra/plugins/runtime-profiler/core";
import {
  OFFICE_SOURCE_MAX_BYTES,
  ensureOfficePdf,
  getOfficePdf,
  isOfficePdfKey,
  retryOfficePdf,
  type OfficeExtension,
} from "../../core";
import {
  cacheDir,
  cachePath,
  removeFailure,
  removeSources,
  tempPath,
} from "./cache";
import { pdfName, sourceName } from "./cache-state";
import { convertOfficePdfJob } from "./jobs";
import { officePdfServed, readOfficePdfState } from "./state";

/** A read touches its PDF at most this often, so the sweep sees it used. */
const TOUCH_EVERY_MS = 24 * 60 * 60 * 1000;

function checkedKey(key: string | undefined): string {
  if (key === undefined || !isOfficePdfKey(key))
    throw new HttpError(
      400,
      `${JSON.stringify(key)} is not a sha256 (64 lowercase hex characters)`,
    );
  return key;
}

/** An upload past `OFFICE_SOURCE_MAX_BYTES` (413). */
class SourceTooLargeError extends Error {}

/**
 * Write `body` to `path` while hashing it, refusing past `maxBytes`. A reader
 * loop, as attachments' `pipeBounded`. Answers the sha256.
 */
async function writeHashed(
  body: ReadableStream<Uint8Array>,
  path: string,
  maxBytes: number,
): Promise<string> {
  const hash = createHash("sha256");
  const out = await open(path, "w");
  const reader = body.getReader();
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new SourceTooLargeError();
      hash.update(value);
      await out.write(value);
    }
  } catch (err) {
    await reader.cancel(err);
    throw err;
  } finally {
    reader.releaseLock();
    await out.close();
  }
  return hash.digest("hex");
}

/**
 * The upload: the deck's bytes, streamed to a temp file in the cache while
 * hashed, renamed to `<key>.src.<ext>` and queued for conversion. A deck
 * already converted, or under way, makes it a no-op — its body is not read.
 */
export const handleEnsureOfficePdf = implementMachine(
  ensureOfficePdf,
  async ({ params, query, body, req }) => {
    const key = checkedKey(params.key);
    const stream = body instanceof Blob ? body.stream() : body;
    const state = await readOfficePdfState(key);
    switch (state.kind) {
      case "unsupported":
        throw new HttpError(409, state.reason);
      case "needs-setup":
        throw new HttpError(
          409,
          "LibreOffice is not installed: install it before converting.",
        );
      case "failed":
        throw new HttpError(
          409,
          "The last conversion of this file failed: retry it first.",
        );
      case "ready":
      case "converting":
        await stream.cancel();
        // Under way: queue it again all the same — dedup folds this onto a
        // pending run, and it is the way back for a source whose run was lost.
        if (state.kind === "converting") await enqueue(key, query.ext);
        return { kind: state.kind };
      case "missing":
        break;
    }
    const declared = req.headers.get("content-length");
    if (declared !== null && Number(declared) > OFFICE_SOURCE_MAX_BYTES) {
      await stream.cancel();
      throw new HttpError(
        413,
        `the file is over ${OFFICE_SOURCE_MAX_BYTES} bytes`,
      );
    }
    await cacheDir();
    const tmp = tempPath(`${key}-src`);
    try {
      let digest: string;
      try {
        digest = await writeHashed(stream, tmp, OFFICE_SOURCE_MAX_BYTES);
      } catch (err) {
        if (err instanceof SourceTooLargeError)
          throw new HttpError(
            413,
            `the file is over ${OFFICE_SOURCE_MAX_BYTES} bytes`,
          );
        throw err;
      }
      if (digest !== key)
        throw new HttpError(
          400,
          `the bytes hash to ${digest}, not the key ${key}`,
        );
      // A failure recorded under another LibreOffice, or an orphaned source
      // of another extension: this upload replaces them.
      await removeFailure(key);
      await removeSources(key);
      await rename(tmp, cachePath(sourceName(key, query.ext)));
    } finally {
      await rm(tmp, { force: true });
    }
    await enqueue(key, query.ext);
    officePdfServed.notify({ key });
    return { kind: "queued" };
  },
);

async function enqueue(key: string, ext: OfficeExtension): Promise<void> {
  await convertOfficePdfJob.enqueue({ key, ext });
}

/** Forget a failed conversion: the state is `missing` again. */
export const handleRetryOfficePdf = implementMachine(
  retryOfficePdf,
  async ({ params }) => {
    const key = checkedKey(params.key);
    await removeFailure(key);
    officePdfServed.notify({ key });
  },
);

/**
 * The converted PDF: the headers the host serves a PDF with (inline,
 * `nosniff`, no `sandbox` CSP — the browser's PDF viewer refuses a sandboxed
 * document, and renders in its own origin anyway), same-site only, ranges
 * (the viewer asks for them), and immutable: the path is the source's hash.
 */
export const handleGetOfficePdf = machineHandler(
  getOfficePdf,
  async (req, params) => {
    const key = params.key;
    if (key === undefined || !isOfficePdfKey(key))
      return new Response("invalid key", { status: 400 });
    const path = cachePath(pdfName(key));
    let lastUsedMs: number;
    try {
      lastUsedMs = (await stat(path)).mtimeMs;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT")
        return new Response("not found", { status: 404 });
      throw err;
    }
    if (wallNow("retention") - lastUsedMs > TOUCH_EVERY_MS) {
      void runTracked("file-viewer-office.touch", async () => {
        const now = new Date();
        try {
          await utimes(path, now, now);
        } catch (err) {
          // The sweep may remove it between the serve and the touch.
          if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
        }
      });
    }
    return rangedBlobResponse(Bun.file(path), req.headers, {
      "Content-Type": "application/pdf",
      ...contentDisposition("inline", "slides.pdf"),
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "same-site",
      "Cache-Control": "private, max-age=31536000, immutable",
    });
  },
);
