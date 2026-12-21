/**
 * A mirror's source: its id and the sha256 of each file it serves.
 *
 * The file set is CLOSED and every file is pinned — the mirror serves a name
 * only if it is listed here, and only the bytes whose digest matches. So a
 * remote file replaced under the same name, or a download that came back
 * corrupted, is refused (502) rather than cached and served as immutable, and
 * every machine serves the same bytes. Pins are written by
 * `scripts/pin.ts`; moving one is a reviewed diff, like any `infra/deps`
 * `download(...)` pin.
 *
 * Plain data with no remote: where the files come from is the mirror's
 * (`defineAssetMirror`, server), a base URL under a declared external
 * service — so the web, which needs only the id, never names a host, and no
 * mirror can fetch from a host no service declares.
 */
export interface AssetMirrorSource<F extends string = string> {
  /** Stable id; the URL segment `/api/asset-mirror/<id>/…`. Must match the id
   *  the web consumer passes to `assetMirrorBase` / `assetMirrorFile`. */
  readonly id: string;
  /** Every file the mirror serves → its lowercase hex sha256. A name is flat,
   *  or one directory deep (`en/data.json`). */
  readonly files: Readonly<Record<F, string>>;
  /**
   * Whether a CDN in front of the site may STORE this mirror's video files
   * (`video/*`). `"not-stored"` (the default) sends `CDN-Cache-Control:
   * no-store` with each one: a CDN passes the bytes through and a browser still
   * caches them. Video is the one kind a CDN's terms restrict (Cloudflare's
   * free plan must not serve mostly video), so storing it is a decision each
   * source makes for itself, never the default a new video inherits.
   */
  readonly videoAtCdn: VideoAtCdn;
}

/** See {@link AssetMirrorSource.videoAtCdn}. */
export type VideoAtCdn = "stored" | "not-stored";

/**
 * The `CDN-Cache-Control` (RFC 9213 — read by CDNs, ignored by browsers) a
 * mirrored file is served with, or null for none: `no-store` for a video of a
 * source that did not opt in to `videoAtCdn: "stored"`.
 */
export function cdnCacheControlFor(
  source: Pick<AssetMirrorSource, "videoAtCdn">,
  contentType: string,
): string | null {
  return contentType.startsWith("video/") && source.videoAtCdn === "not-stored"
    ? "no-store"
    : null;
}

const SHA256_HEX = /^[0-9a-f]{64}$/;

function isFlatSegment(s: string): boolean {
  return (
    s.length > 0 && !s.includes("/") && !s.includes("\\") && !s.includes("..")
  );
}

/**
 * Declare a mirror's source. Throws at module eval on a malformed pin or name,
 * so a typo never reaches a request.
 */
export function defineAssetMirrorSource<const F extends string>(spec: {
  id: string;
  files: Readonly<Record<F, string>>;
  /** Default `"not-stored"` — see {@link AssetMirrorSource.videoAtCdn}. */
  videoAtCdn?: VideoAtCdn;
}): AssetMirrorSource<F> {
  if (!isFlatSegment(spec.id)) {
    throw new Error(`[asset-mirror] invalid mirror id "${spec.id}"`);
  }
  const names = Object.keys(spec.files) as F[];
  if (names.length === 0) {
    throw new Error(
      `[asset-mirror:${spec.id}] a mirror pins at least one file`,
    );
  }
  for (const name of names) {
    const segments = name.split("/");
    if (segments.length > 2 || !segments.every(isFlatSegment)) {
      throw new Error(
        `[asset-mirror:${spec.id}] "${name}" is not a flat name or one directory deep`,
      );
    }
    if (!SHA256_HEX.test(spec.files[name])) {
      throw new Error(
        `[asset-mirror:${spec.id}] "${name}" pins "${spec.files[name]}", not a lowercase hex sha256`,
      );
    }
  }
  return {
    id: spec.id,
    files: spec.files,
    videoAtCdn: spec.videoAtCdn ?? "not-stored",
  };
}

/** The pinned digest of `name`, or `undefined` when the mirror does not serve it. */
export function pinOf(
  source: AssetMirrorSource,
  name: string,
): string | undefined {
  return Object.hasOwn(source.files, name)
    ? (source.files as Record<string, string>)[name]
    : undefined;
}

/** A download whose bytes are not the pinned ones. */
export class AssetPinMismatchError extends Error {
  constructor(
    readonly url: string,
    readonly expected: string,
    readonly actual: string,
  ) {
    super(
      `${url} downloaded with sha256 ${actual}, expected the pinned ${expected}`,
    );
    this.name = "AssetPinMismatchError";
  }
}

/** Lowercase hex sha256 of `bytes` — the host's native digest (Web Crypto, on Bun and in a browser). */
export async function sha256OfBytes(
  bytes: Uint8Array<ArrayBuffer>,
): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Check downloaded bytes against their pin — the one check behind both the
 * lazy cache miss (`server/`) and the release prewarm (`bundle`), each of
 * which downloads the file with {@link downloadPinnedFile}. `from` is the URL the bytes came from, named in the error.
 * Resolves only when the bytes hash to the pin; throws on an unpinned name or
 * a mismatch ({@link AssetPinMismatchError}), and the caller writes nothing
 * then.
 */
export async function verifyPinnedBytes(
  source: AssetMirrorSource,
  name: string,
  bytes: Uint8Array<ArrayBuffer>,
  from: string,
): Promise<void> {
  const expected = pinOf(source, name);
  if (expected === undefined) {
    throw new Error(`[asset-mirror:${source.id}] "${name}" is not pinned`);
  }
  const actual = await sha256OfBytes(bytes);
  if (actual !== expected) {
    throw new AssetPinMismatchError(from, expected, actual);
  }
}

/**
 * Where a pinned file lives in the cache, relative to its root: under its
 * digest, `<id>/<sha256>` — content-addressed, so a file is only ever read
 * back as the bytes it was verified to be, a re-pin is a new entry (never an
 * overwrite), and an entry cached before pins existed is never served.
 */
export function cachedFileSegments(
  source: AssetMirrorSource,
  sha256: string,
): readonly [string, string] {
  return [source.id, sha256];
}

/**
 * Where a mirror's files come from: its source and the remote base URL (no
 * trailing `/`) the server mirror (`defineAssetMirror`) derived from its
 * declared service. Only a mirror has one — core never spells a remote.
 */
export interface MirrorRemote {
  readonly source: AssetMirrorSource;
  readonly remoteBaseUrl: string;
}

/** The remote URL of one file: `<remoteBaseUrl>/<name>`, each segment encoded (`PP C#1.ogg` → `PP%20C%231.ogg`). */
export function mirroredFileUrl(remote: MirrorRemote, name: string): string {
  return `${remote.remoteBaseUrl}/${name.split("/").map(encodeURIComponent).join("/")}`;
}

/**
 * Download one pinned file from a mirror's remote with `send` and check it
 * against its pin — the one download behind both the lazy cache miss
 * (`server/`, sending through the service's client) and the release prewarm
 * (`bundle`). Throws on an upstream failure or a pin mismatch; the caller
 * writes nothing then.
 */
export async function downloadPinnedFile(
  remote: MirrorRemote,
  name: string,
  send: (request: Request) => Promise<Response>,
): Promise<Uint8Array<ArrayBuffer>> {
  const upstream = mirroredFileUrl(remote, name);
  const res = await send(new Request(upstream));
  if (!res.ok) throw new Error(`upstream ${res.status} (${upstream})`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  await verifyPinnedBytes(remote.source, name, bytes, upstream);
  return bytes;
}
