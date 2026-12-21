import { PRODUCT_NAME } from "@plugins/framework/plugins/product-name/core";
import { ServiceUnreachable } from "@plugins/integrations/plugins/billing/server";
import { awakeTimeoutSignal } from "@plugins/packages/plugins/deadline/core";
import {
  WALLPAPER_SEARCH_MAX_RESULTS,
  type WallpaperResult,
} from "@plugins/apps/plugins/desktop/plugins/wallpaper/core";
import { openverseService } from "./service";

/** Openverse image-search endpoint (no API key needed for basic use). */
const OPENVERSE_ENDPOINT = "https://api.openverse.org/v1/images/";
/**
 * Openverse rejects requests without a `User-Agent` (returns 401), so identify
 * the app explicitly — see https://api.openverse.org/v1/#tag/auth.
 */
const USER_AGENT = `${PRODUCT_NAME}/1.0 (+https://equin.ai; desktop wallpaper picker)`;
/**
 * Cap the result grid at the search's own cap — one page is plenty for picking
 * a wallpaper. 20 is also the most Openverse serves an anonymous request: a
 * larger `page_size` is answered 401 ("page_size may not exceed 20 for
 * anonymous requests").
 */
const PAGE_SIZE = WALLPAPER_SEARCH_MAX_RESULTS;
/** How long one search may take before the picker shows it failed. */
const SEARCH_TIMEOUT_MS = 20_000;

/**
 * One result object from the Openverse `/v1/images/` response. Only the fields
 * we map are typed; the response carries many more (filesize, tags, …) we ignore.
 */
interface OpenverseImage {
  id: string;
  title?: string;
  creator?: string;
  url: string;
  thumbnail?: string;
  license?: string;
  license_version?: string;
  license_url?: string;
  foreign_landing_url?: string;
}

interface OpenverseResponse {
  results?: OpenverseImage[];
}

/** Compose the human license label, e.g. `"by-nc 2.0"`. */
function licenseLabel(image: OpenverseImage): string | undefined {
  if (!image.license) return undefined;
  return image.license_version
    ? `${image.license} ${image.license_version}`
    : image.license;
}

function toResult(image: OpenverseImage): WallpaperResult {
  return {
    id: image.id,
    thumbUrl: image.thumbnail ?? image.url,
    fullUrl: image.url,
    attribution: {
      creator: image.creator,
      license: licenseLabel(image),
      licenseUrl: image.license_url,
      sourceUrl: image.foreign_landing_url ?? image.url,
      title: image.title,
    },
  };
}

/**
 * Search Openverse for open-license images matching `q` — one page of at most
 * {@link PAGE_SIZE}. Network conditions and a failed response throw an
 * Error (the picker shows the failure, with Retry) — Openverse's rate limit
 * included: it is a passing failure a Retry can heal, never a refusal (a
 * refused question is never re-asked); unexpected errors rethrow so they crash loudly
 * rather than masquerade as "no results".
 */
export async function searchOpenverse(q: string): Promise<WallpaperResult[]> {
  const search = new URLSearchParams({
    q,
    page_size: String(PAGE_SIZE),
    license_type: "all",
    mature: "false",
  });
  const url = `${OPENVERSE_ENDPOINT}?${search.toString()}`;

  let res: Response;
  try {
    // Through Openverse's client: the egress audit sees the call as its own.
    res = await openverseService.fetch(
      new Request(url, {
        headers: { accept: "application/json", "user-agent": USER_AGENT },
        signal: awakeTimeoutSignal(SEARCH_TIMEOUT_MS),
      }),
    );
  } catch (err) {
    // Expected failure modes: Openverse not reached (ServiceUnreachable), a
    // network-level fetch failure past that (TypeError), or the timeout.
    // Anything else is unexpected → rethrow so it crashes loudly rather than
    // masquerading as "search failed".
    if (
      err instanceof ServiceUnreachable ||
      err instanceof TypeError ||
      (err instanceof DOMException &&
        (err.name === "AbortError" || err.name === "TimeoutError"))
    ) {
      throw new Error("Openverse search failed (network).", { cause: err });
    }
    throw err;
  }

  // Openverse's anonymous tier is heavily rate-limited (Cloudflare-fronted): once
  // the small anonymous burst is spent it answers 401/429. That passes, so it is
  // a failure (the read's error, with Retry), not a refusal: a refusal is the
  // answer to the question, and the same question is never asked again.
  if (res.status === 401 || res.status === 429) {
    throw new Error(
      `Openverse is rate-limiting anonymous requests (status ${res.status}).`,
    );
  }
  if (!res.ok) {
    throw new Error(`Openverse search failed (status ${res.status}).`);
  }

  const body = (await res.json()) as OpenverseResponse;
  return (body.results ?? []).slice(0, PAGE_SIZE).map(toResult);
}
