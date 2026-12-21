import {
  type AppPath,
  joinAppPath,
} from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import { createHash } from "node:crypto";
import { exists, stat } from "@plugins/packages/plugins/timed-fs/core";
import { mkdir, rename, utimes, writeFile } from "node:fs/promises";
import { cpus } from "node:os";
import { HttpError } from "@plugins/infra/plugins/endpoints/server";
import {
  inertHeaders,
  openHostFile,
  resolveHostPath,
  type HostFileOpen,
} from "@plugins/infra/plugins/host-fs/server";
import { runTracked } from "@plugins/infra/plugins/runtime-profiler/core";
import { createInflight } from "@plugins/packages/plugins/inflight/core";
import { createSemaphore } from "@plugins/packages/plugins/semaphore/core";
import {
  parseEdge,
  resizedVersion,
  type ResizedEdge,
} from "@plugins/infra/plugins/paths/plugins/file-systems/core";
import { asUserPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import { wallNow } from "@plugins/packages/plugins/deadline/core";

/** JPEG / WebP quality of a resized copy: invisible loss at thumbnail and screen sizes. */
const QUALITY = 82;
/** A hit touches its copy at most this often, so the sweep sees it used. */
const TOUCH_EVERY_MS = 24 * 60 * 60 * 1000;

/**
 * Decoding a 30-megapixel JPEG takes ~150 ms of CPU. Only the backend whose
 * page is browsing images serves these, so the bound is per process: enough to
 * fill a grid quickly, not the whole box.
 */
const builds = createSemaphore(Math.max(2, Math.floor(cpus().length / 2)));
const inflight = createInflight("image-resize");

type Opened = Extract<HostFileOpen, { kind: "ok" }>;

/** A copy in the cache: its file and its content type. */
type Copy = { file: string; type: "image/jpeg" | "image/webp" };

const EXT = { "image/jpeg": "jpg", "image/webp": "webp" } as const;

function cacheKey(file: Opened, edge: ResizedEdge): string {
  return createHash("sha256")
    .update(`${file.path}\0${resizedVersion(file)}\0${edge}`)
    .digest("hex");
}

async function cached(dir: AppPath, key: string): Promise<Copy | null> {
  for (const type of ["image/jpeg", "image/webp"] as const) {
    const file = joinAppPath(dir, `${key}.${EXT[type]}`);
    if (await exists(file)) return { file, type };
  }
  return null;
}

/**
 * The failures that are the bytes, not the code: the client falls back to the
 * original. `ERR_IMAGE_FORMAT_UNSUPPORTED` is a format this host has no codec
 * for (TIFF and AVIF on Linux, which decodes them only through the OS).
 * Anything else (out of memory, an encode failure) is thrown as is.
 */
const UNDECODABLE: ReadonlySet<string> = new Set([
  "ERR_IMAGE_UNKNOWN_FORMAT",
  "ERR_IMAGE_DECODE_FAILED",
  "ERR_IMAGE_FORMAT_UNSUPPORTED",
  "ERR_IMAGE_TOO_MANY_PIXELS",
] satisfies Bun.Image.ErrorCode[]);

/** Whether `err` is Bun.Image refusing the bytes themselves. */
export function isUndecodable(err: unknown): err is Error {
  return (
    err instanceof Error &&
    UNDECODABLE.has((err as NodeJS.ErrnoException).code ?? "")
  );
}

/**
 * Decode, rotate upright (Bun.Image applies EXIF orientation by default),
 * shrink, encode — the whole of a resize. A JPEG source stays JPEG; every
 * other format may carry transparency (Bun.Image does not say whether it
 * does), so it becomes WebP, which keeps it.
 */
export async function resizeBytes(
  bytes: Uint8Array,
  edge: ResizedEdge,
): Promise<{ data: Uint8Array; type: Copy["type"] }> {
  const image = new Bun.Image(bytes);
  const { format } = await image.metadata();
  const pipeline = image.resize(edge, edge, {
    fit: "inside",
    withoutEnlargement: true,
  });
  return format === "jpeg"
    ? {
        data: await pipeline.jpeg({ quality: QUALITY }).bytes(),
        type: "image/jpeg",
      }
    : {
        data: await pipeline.webp({ quality: QUALITY }).bytes(),
        type: "image/webp",
      };
}

/** Thrown when the bytes cannot be decoded: the client falls back to the original. */
class UndecodableImageError extends Error {}

async function build(
  dir: AppPath,
  file: Opened,
  edge: ResizedEdge,
  key: string,
): Promise<Copy> {
  const hit = await cached(dir, key);
  if (hit) return hit;
  return builds.run(async () => {
    const bytes = await file.read();
    let out: Awaited<ReturnType<typeof resizeBytes>>;
    try {
      out = await resizeBytes(bytes, edge);
    } catch (err) {
      if (isUndecodable(err))
        throw new UndecodableImageError(`${file.path}: ${err.message}`);
      throw err;
    }
    await mkdir(dir, { recursive: true });
    const target = joinAppPath(dir, `${key}.${EXT[out.type]}`);
    const tmp = joinAppPath(dir, `.tmp-${key}-${process.pid}`);
    await writeFile(tmp, out.data);
    await rename(tmp, target);
    return { file: target, type: out.type };
  });
}

async function touch(file: string): Promise<void> {
  const st = await stat(file);
  if (wallNow("retention") - st.mtimeMs < TOUCH_EVERY_MS) return;
  const now = new Date();
  await utimes(file, now, now);
}

/**
 * `GET /api/files/computer/image/resized?path&edge&v` — a raw handler: the response is
 * image bytes with their own status and headers.
 */
export function makeResizedHandler(dir: () => AppPath) {
  return async function handleResized(req: Request): Promise<Response> {
    const params = new URL(req.url, "http://localhost").searchParams;
    const raw = params.get("path");
    const edge = parseEdge(params.get("edge") ?? "");
    if (raw === null) return new Response("Missing path", { status: 400 });
    if (edge === null) return new Response("Bad edge", { status: 400 });
    let file: HostFileOpen;
    try {
      file = await openHostFile(resolveHostPath(raw));
    } catch (err) {
      if (err instanceof HttpError)
        return new Response(err.message, { status: err.status });
      throw err;
    }
    switch (file.kind) {
      case "missing":
        return new Response(`Not found: ${file.path}`, { status: 404 });
      case "denied":
        return new Response(`Permission denied: ${file.path}`, { status: 403 });
      case "not-a-file":
        return new Response(`Not a file: ${file.path}`, { status: 400 });
      case "unreadable-archive":
        return new Response(
          `Unreadable archive member (${file.reason}): ${file.path}`,
          { status: 422 },
        );
      case "ok":
        break;
    }
    const key = cacheKey(file, edge);
    let copy: Copy;
    try {
      copy = await inflight.run(key, () => build(dir(), file, edge, key));
    } catch (err) {
      if (err instanceof UndecodableImageError)
        return new Response(err.message, { status: 415 });
      throw err;
    }
    void runTracked("host-fs-image.touch", async () => {
      try {
        await touch(copy.file);
      } catch (err) {
        // The sweep may remove a copy between the serve and the touch.
        if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
      }
    });
    // The URL names the version it wants; only a match is the same bytes forever.
    const current = params.get("v") === resizedVersion(file);
    return new Response(Bun.file(copy.file), {
      headers: {
        ...inertHeaders(asUserPath(file.path), copy.type),
        "Content-Type": copy.type,
        "Accept-Ranges": "none",
        "Cache-Control": current
          ? "private, max-age=31536000, immutable"
          : "no-cache",
      },
    });
  };
}
