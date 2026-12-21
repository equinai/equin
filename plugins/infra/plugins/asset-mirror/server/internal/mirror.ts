import type { Registration } from "@plugins/framework/plugins/server-core/core";
import type { ExternalServiceClient } from "@plugins/integrations/plugins/billing/server";
import {
  downloadPinnedFile,
  type AssetMirrorSource,
  type MirrorRemote,
} from "../../core";

/**
 * The external service a mirror fetches its remote through: a declared
 * service's client (`defineExternalService`, integrations/billing — branded,
 * so no look-alike object stands in for one) whose fetch takes no charge — a
 * mirror downloads each pinned file once, so a service with client-counted
 * quotas (whose fetch needs a charge) is a type error here. Its `hosts` are
 * literal types, which the mirror's base URL is typed against.
 */
export type MirrorService<H extends string = string> = ExternalServiceClient<
  Record<never, never>,
  Record<never, never>,
  never,
  H
>;

/** The service's exact hosts (a wildcard is no host to name). */
type ExactHost<H extends string> = H extends `*.${string}` ? never : H;

/**
 * A base URL on one of the service's exact declared hosts: `https://<host>`
 * or `https://<host>/<path>`. A host the service does not declare does not
 * type-check; neither does a wildcard (`*.domain`) host — a mirror names the
 * one host it downloads from — nor a service with runtime hosts (the user's
 * own).
 */
export type MirrorRemoteBase<H extends string> =
  `https://${ExactHost<H>}` | `https://${ExactHost<H>}/${string}`;

/**
 * A registered mirror: its pinned source and where the files come from — a
 * base URL under a declared external service, and the service's client every
 * cache miss fetches through. Add it to a server plugin's `register: [...]`
 * (it is the registration token), and list `ExternalService(service)` in the
 * same plugin's contributions — the client refuses a call from a service the
 * catalogue lacks.
 */
export interface AssetMirror<F extends string = string>
  extends Registration, MirrorRemote {
  readonly source: AssetMirrorSource<F>;
  readonly service: MirrorService;
  /** The remote base URL, no trailing `/`. A file is `<remoteBaseUrl>/<encoded name>`. */
  readonly remoteBaseUrl: string;
}

/**
 * Module-load-time registry: mirror id → its mirror. Populated by each
 * mirror's `register()` during the plugin register phase; read by the mirror
 * route handler at request time. Mirrors the `defineJob` pattern
 * (`@plugins/infra/plugins/jobs` registry) — a lazy register-token write so the
 * registry is fully populated before any route is served.
 */
export const mirrorRegistry = new Map<string, AssetMirror>();

/**
 * Declare an asset mirror: a pinned source (`defineAssetMirrorSource`, core)
 * served from a remote under a declared external service. The remote is the
 * service's — `remoteBaseUrl` is typed against the service's declared hosts
 * (and checked against them here, for a cast past the type) — so a mirror
 * cannot name a host no service declares. Add the result to a server
 * plugin's `register: [...]`. After registration, the primitive's route
 * serves each file the source pins at `/api/asset-mirror/<id>/<file>` —
 * downloading it once through the service's client on its first request,
 * keeping it only if it hashes to its pin, and serving it from the cache
 * thereafter. A name the source does not pin is a 404.
 */
export function defineAssetMirror<F extends string, H extends string>(spec: {
  source: AssetMirrorSource<F>;
  service: MirrorService<H>;
  remoteBaseUrl: NoInfer<MirrorRemoteBase<H>>;
}): AssetMirror<F> {
  const { source, service } = spec;
  const url = new URL(spec.remoteBaseUrl);
  if (
    url.protocol !== "https:" ||
    url.search !== "" ||
    url.hash !== "" ||
    !(service.hosts as readonly string[]).includes(url.hostname)
  ) {
    throw new Error(
      `[asset-mirror:${source.id}] remote "${spec.remoteBaseUrl}" is not an https URL on a host service ${service.id} declares exactly (hosts: ${service.hosts.join(", ") || "none"})`,
    );
  }
  const mirror: AssetMirror<F> = {
    source,
    service,
    remoteBaseUrl: spec.remoteBaseUrl.replace(/\/$/, ""),
    register() {
      const existing = mirrorRegistry.get(source.id);
      if (existing !== undefined && existing !== mirror) {
        throw new Error(
          `[asset-mirror] mirror id "${source.id}" is declared by two mirrors — declare it once and share it`,
        );
      }
      mirrorRegistry.set(source.id, mirror);
    },
  };
  return mirror;
}

/**
 * Download one pinned file through the mirror's service client and check it
 * against its pin (`downloadPinnedFile`, core). Throws on an upstream failure
 * or a pin mismatch; the caller writes nothing then.
 */
export function downloadMirroredFile(
  mirror: AssetMirror,
  name: string,
): Promise<Uint8Array<ArrayBuffer>> {
  return downloadPinnedFile(mirror, name, (request) =>
    mirror.service.fetch(request),
  );
}
