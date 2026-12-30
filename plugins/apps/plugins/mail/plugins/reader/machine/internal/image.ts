import {
  isUnreachableError,
  safeFetch,
  SsrfError,
} from "@plugins/infra/plugins/safe-fetch/server";
import { defineLogSink } from "@plugins/primitives/plugins/log-channels/server";
import { UNTRUSTED_HEADERS, verifyMail } from "../../server";
import { sniffImageType } from "./sniff";

// The image proxy: a remote image of a mail body, fetched by THIS computer's
// server (SSRF-guarded, `safeFetch` resolves through node:dns), so the sender
// never sees the reader's address. A host without the computer has no such
// fetch: the endpoint is declared needsMachine.

/** A remote image larger than this is not proxied. */
const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
/** How long the proxy waits on a sender's server. */
const IMAGE_TIMEOUT_MS = 15_000;

// ── the image proxy ──────────────────────────────────────────────────────

/**
 * Why the proxy draws no image, each kind once. The page never reads the
 * answer (an `<img>` in the opaque-origin frame): the reason is the log
 * line's, and the reader sees the broken-image box ({@link BROKEN_IMAGE_SVG}).
 */
export type ImageRefusal =
  /** The URL is not one this process signed (a restart re-keys: the body re-renders). */
  | { reason: "unsigned" }
  /** The URL names a host safeFetch may not call: not public, or a paid service's. */
  | { reason: "blocked"; host: string; message: string }
  /** The sender's server could not be reached, or cut the body. */
  | { reason: "upstream-unreachable"; host: string; message: string }
  /** The sender's server answered an error status. */
  | { reason: "upstream-status"; host: string; status: number }
  /** The sender's server answered 2xx with bytes that are no image (a JSON or HTML error page). */
  | {
      reason: "upstream-not-image";
      host: string;
      type: string | null;
      excerpt: string;
    }
  /** The image is past {@link IMAGE_MAX_BYTES}. */
  | { reason: "too-large"; host: string };

const proxyLog = defineLogSink({
  id: "mail-image-proxy",
  description:
    "Every remote mail image the proxy could not draw because of the sender's server (mail/reader machine, each a 502 and so not in http-refusals): the reason (upstream-unreachable, upstream-status, upstream-not-image, too-large), the image's host, and what the host answered.",
});

/**
 * The broken-image box every refusal draws: a light box filling whatever
 * size the body gave the `<img>`, a crossed picture centred in it at its own
 * size. It has no size or ratio of its own, so the `<img>`'s declared one
 * holds under the frame's `height:auto` (a 600×200 banner stays 600×200, a
 * tracking pixel 1×1); an undeclared one is the browser's 300×150.
 */
const BROKEN_IMAGE_SVG = (title: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg"><title>${escapeXml(title)}</title>` +
  `<rect width="100%" height="100%" fill="#f1f3f4" stroke="#dadce0"/>` +
  `<svg x="50%" y="50%" overflow="visible"><g transform="translate(-8,-8)" fill="none" stroke="#80868b" stroke-width="1.5">` +
  `<rect x="1" y="2" width="14" height="12" rx="1.5"/><path d="M3 12l3.5-4 2.5 3 1.5-1.5L13 12"/><path d="M1 1l14 14"/>` +
  `</g></svg></svg>`;

function escapeXml(s: string): string {
  return s.replace(
    /[<>&"]/g,
    (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!,
  );
}

/**
 * The HTTP status a refusal answers: 403 for a URL this proxy will not fetch
 * (not signed here, or a host safeFetch may not call), 502 for a sender's
 * server that gave no image.
 */
function statusOf(r: ImageRefusal): number {
  return r.reason === "unsigned" || r.reason === "blocked" ? 403 : 502;
}

/**
 * One refusal, answered as the broken-image box. A 502 is logged with its
 * host here; a 403 is already in `http-refusals` (the box's title names it).
 */
function imageRefused(r: ImageRefusal): Response {
  const status = statusOf(r);
  if (status === 502) proxyLog.publish(JSON.stringify(r));
  return new Response(BROKEN_IMAGE_SVG(JSON.stringify(r)), {
    status,
    headers: {
      ...UNTRUSTED_HEADERS,
      "content-type": "image/svg+xml",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
    },
  });
}

/** `GET /api/mail/image/:sig?u=` — a remote image the server signed, fetched SSRF-guarded. */
export async function handleImage(
  req: Request,
  params: Record<string, string>,
): Promise<Response> {
  const url = new URL(req.url).searchParams.get("u");
  const sig = params.sig ?? "";
  if (url === null || !(await verifyMail("image", [url], sig))) {
    return imageRefused({ reason: "unsigned" });
  }
  // A signed URL is one `remoteImageUrls` took as http(s): it parses.
  const host = new URL(url).host;
  let res: Response;
  try {
    res = await safeFetch(url, {
      timeoutMs: IMAGE_TIMEOUT_MS,
      headers: { accept: "image/*" },
    });
  } catch (err) {
    if (err instanceof SsrfError) {
      return imageRefused({ reason: "blocked", host, message: err.message });
    }
    if (isUnreachableError(err)) {
      return imageRefused({
        reason: "upstream-unreachable",
        host,
        message: String(err),
      });
    }
    throw err;
  }
  if (!res.ok) {
    await res.body?.cancel();
    return imageRefused({
      reason: "upstream-status",
      host,
      status: res.status,
    });
  }
  const declared = Number(res.headers.get("content-length") ?? "0");
  if (declared > IMAGE_MAX_BYTES) {
    await res.body?.cancel();
    return imageRefused({ reason: "too-large", host });
  }
  let bytes: Uint8Array<ArrayBuffer> | null;
  try {
    bytes = await readBounded(res, IMAGE_MAX_BYTES);
  } catch (err) {
    // The sender's server cut or stalled the body: a network peer's failure.
    if (isUnreachableError(err) || isAbort(err)) {
      return imageRefused({
        reason: "upstream-unreachable",
        host,
        message: String(err),
      });
    }
    throw err;
  }
  if (bytes === null) return imageRefused({ reason: "too-large", host });
  const type = servedType(res.headers.get("content-type"), bytes);
  if (type === null) {
    return imageRefused({
      reason: "upstream-not-image",
      host,
      type: res.headers.get("content-type"),
      excerpt: new TextDecoder().decode(bytes.subarray(0, 200)),
    });
  }
  return new Response(bytes, {
    headers: {
      ...UNTRUSTED_HEADERS,
      "content-type": type,
      // The reader's browser keeps it; nothing about the reader goes back.
      "cache-control": "private, max-age=86400",
      "referrer-policy": "no-referrer",
    },
  });
}

/**
 * The type the image is served as: a declared `image/*` as declared (as
 * before, an SVG under the sandbox policy), else the raster type its bytes
 * begin with — many hosts label real images `application/octet-stream` or
 * send no type. `null`: the bytes are no image (a JSON or HTML error body).
 */
export function servedType(
  declared: string | null,
  bytes: Uint8Array,
): string | null {
  if (declared !== null && /^image\//i.test(declared)) return declared;
  return sniffImageType(bytes);
}

function isAbort(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === "AbortError" || err.name === "TimeoutError")
  );
}

/** The body, read as it arrives and dropped past `max` (a missing or false length is no bound). */
async function readBounded(
  res: Response,
  max: number,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const reader = res.body?.getReader();
  if (reader === undefined) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}
