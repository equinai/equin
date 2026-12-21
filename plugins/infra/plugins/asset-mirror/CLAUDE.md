# asset-mirror

Generic mirror for remote binary assets, on every host. A plugin declares a
mirror — the sha256 of every file it serves, and a remote under a declared
external service; the primitive downloads
each requested file once, keeps it only if its bytes hash to the pin, into its cache
— the `assetMirrorFiles` data-files root over `cache/asset-mirror` — and serves
it same-origin thereafter. On the desktop that root is the computer's disk
(bound by `machine/`, outside any worktree, so the download happens at most
once per machine, and a release bundle seeds it); in a browser host it is
the host's `data-files` store — memory written through to the host's storage
(`browser-server/host-storage`), so with a persistent host (the demo's
IndexedDB) each file is fetched from its remote once per browser profile, and
a returning visitor's samples never leave the browser.

## API

```ts
// shared/source.ts (or core/) — the source: a closed, pinned file set, no remote
import { defineAssetMirrorSource } from "@plugins/infra/plugins/asset-mirror/core";
import { MY_PINS } from "./pins"; // written by scripts/pin.ts

export const mySource = defineAssetMirrorSource({
  id: "my-assets",
  files: MY_PINS, // { "logo.png": "<sha256 hex>", "en/data.json": "…" }
});

// server/internal/service.ts — the remote's host, a declared external service
export const myService = defineExternalService({
  id: "my-cdn", provider: "example", account: "anonymous",
  hosts: ["cdn.example.com"], consoleUrl: "https://example.com",
  cost: { free: "…" }, limits: { none: "…" },
});

// server/internal/mirror.ts — the mirror: source + service + a base URL on its hosts
export const myMirror = defineAssetMirror({
  source: mySource,
  service: myService,
  remoteBaseUrl: "https://cdn.example.com/assets", // typed against myService's hosts
});

// server/index.ts — register the mirror, list the service in the catalogue
export default {
  contributions: [ExternalService(myService)],
  register: [myMirror],
} satisfies ServerPluginDefinition;
```

### The remote is a declared service

A mirror's remote is never a free-form host: `service` is a billing client
(branded: only `defineExternalService` makes one, so no look-alike object
stands in) and `remoteBaseUrl` is typed `https://<host>[/<path>]` over the
exact literal hosts it declares (the client's `hosts`; a `*.domain` wildcard
is no host to name), so a host no service declares does not type-check — and `defineAssetMirror` checks it again at module eval, for a cast
past the type. Every cache miss downloads through the service's client, so
the egress audit sees it as a call of that service and a provider refusal is
recorded. The service must be a client whose fetch takes no charge (a mirror
downloads each file once; a service with client-counted quotas is a type
error). The source (core) holds no remote at all, so the web — which needs only
the id — never names a host. Before 2026-12-21 a source took a bare
`remoteBaseUrl` string, and two mirrors fetched hosts no service declared
(report-1797808734-nw127b).

### Pins

Every file a mirror serves is pinned by sha256, like every other download in
the repo (`infra/deps`' `download(...)`): a remote asset replaced under the
same name, or a download that came back corrupted, is refused — never cached,
served as immutable for a year, or served differently on two machines.

- **Closed set.** A name the source does not pin is a **404**; the mirror is
  not an open proxy onto its remote.
- **Checked before written.** Both the cache miss and the release prewarm
  download through `downloadPinnedFile` (core; the mirror's `mirroredFileUrl`,
  the bytes checked by `verifyPinnedBytes` — Web Crypto, every host); a mismatch throws `AssetPinMismatchError` — the route
  logs it and answers **502**, the release prewarm aborts.
- **Content-addressed cache.** A file is stored at `<id>/<sha256>`
  (`cachedFileSegments`), so it is only ever read back as the bytes it was
  verified to be, a re-pin is a new entry rather than an overwrite, and a file
  cached before pins existed (`<id>/<name>`) is never served.
- **Pinning.** `./equin run plugins/infra/plugins/asset-mirror/scripts/pin.ts
  --base <the mirror's remoteBaseUrl> --out <plugin>/shared/pins.ts --export MY_PINS
  [--names-json names.json] [name …]` downloads each file and writes the
  module. A pin is the reviewed bytes: re-pin after reviewing a remote change,
  never to make a mismatch go away. Keep the pins in their own module, imported
  by the source only, so a web bundle that needs the id never carries them.
- **A file set derived from code** (Sonata's samplers: smplr's `LAYERS`, the GM
  table) is held equal to its pins by the consumer's own test
  (`piano/shared/source.test.ts`, `soundfont/web/gm.test.ts`).

```ts
// web — a library that fetches `<base>/<file>` itself, through a fetch hook
import { assetMirrorBase } from "@plugins/infra/plugins/asset-mirror/core";
import { assetFetchOver } from "@plugins/infra/plugins/endpoints/web";

const at = assetFetchOver(transport, assetMirrorBase("my-assets"));
if (at.kind === "unavailable") return <Text>{at.message}</Text>;
// at.base === "/api/asset-mirror/my-assets"; at.fetch(`${at.base}/logo.png`)
// loads over the subtree's transport — the page's server, or a demo's worker
```

The routes are declarations (`getMirroredFile` / `getMirroredNestedFile` in
`core/`, literal `route:`s) served by the portable `server/` half, so the
browser-host coverage guard reads them like any endpoint. A library that only
takes a URL (frimousse, the emoji picker) resolves the base with
`useAssetUrl`, which answers `fetch-only` on a transport no URL reaches (a
browser host): such a sink says it is not available there. Sonata's samplers
take a fetch hook (`InstrumentAssets`, `apps/sonata/audio/instruments`), so
they play in the demo. There is no hand-spelled `/api/asset-mirror` string.

## Prewarm (offline cold start)

Lazy download is the fallback; it only populates the cache on the **first online
request**. A freshly-installed release launched offline therefore has an empty
cache and degrades silently. To ship assets offline-ready, a plugin declares a
**prewarm contribution** — the set of files the release pipeline should bake into
the bundle for **every mirror in the composition's closure**.

```ts
// <plugin>/prewarm/index.ts — default-export the descriptor
import { defineAssetMirrorPrewarm } from "@plugins/infra/plugins/asset-mirror/server";
import { myMirror } from "../server"; // the plugin's server barrel re-exports it

export default defineAssetMirrorPrewarm({
  mirror: myMirror,
  files: ["logo.png"], // optional: a subset of the pinned names (tsc), every one by default
});
```

The `defineCollectedDir("prewarm")` marker (in this plugin's `core/`) makes
`./equin build` codegen discover every `prewarm/index.ts` into
`core/prewarm.generated.ts`, and a composition build emits the closure-filtered
`core/prewarm.composition.<name>.generated.ts` — keyed by composition name, like
every other filtered registry, so two compositions never share one. The
mechanism:

- **Release** (`release.ts` `[3.5]`) calls
  `runAssetMirrorPrewarm({ composition, destRoot })` (the `bundle` sub-plugin), which reads that
  composition's closure-filtered registry and downloads each declared file,
  checked against its pin, into `<destRoot>/<id>/<sha256>` — the cache's own
  layout (fail-loud: any failed download or mismatch aborts the release).
- **Launch** (`launch.ts`) calls `seedAssetMirrorCache({ bundleRoot, dataDir })` (the `bundle` sub-plugin),
  which copies the bundled `asset-mirror/` tree into the cache's declared spot
  beneath `dataDir` **copy-if-absent** — never clobbering a user's
  already-downloaded samples. `dataDir` is a parameter (the target may be a fresh
  install's root, e.g. a preview under `/tmp`), so the subpath comes from
  `assetMirrorRelativeToRoot()` in `data-dirs/` rather than `.path`.

The prewarm descriptor carries the mirror itself, so the id, the remote (under
its service) and the pins live once; the release runner reads it without
booting the server (a `prewarm/` folder may import `server`, for this). The
release downloads with its own fetch, not the service's client — it boots no
server, so there is no catalogue for the client to check — from the mirror's
own URL, so its host is still one the service declares.

## Caveats

- **Fail-loud is server-side.** A cache miss that cannot reach the remote
  source, or whose bytes are not the pinned ones, logs an error and returns **502** — it never writes a partial/placeholder file.
  Callers that swallow non-200 responses (e.g. smplr's sample loader) will
  therefore degrade silently on the client; the loud signal is the server log +
  the browser Network tab, not a client exception.
- **Old cache entries.** Files cached under `<id>/<name>` before pins existed
  are no longer read, and nothing deletes them yet (≈ a few hundred MB at most
  per machine).
- **First request only.** Files are fetched lazily, on demand — there is no
  prefetch. The first (online) use of a consumer populates the cache.
- **Flat names, or one directory deep.** A mirrored path is `:file` or
  `:dir/:file` (e.g. emojibase's `en/data.json`) — the server router has no
  splat, so each depth is its own route key onto one handler. Every segment is
  flat (no `/`, `\`, `..`), checked when the source is declared. Segments are URL-encoded by the consumer and
  decoded server-side, then re-encoded one by one for the upstream fetch.

## Video at a CDN

A mirrored video (`video/*`) is served with `CDN-Cache-Control: no-store`
(RFC 9213: read by CDNs, ignored by browsers, which still cache it for a year)
unless its source declares `videoAtCdn: "stored"` (`cdnCacheControlFor`,
`core/source.ts`). Video is the one kind a CDN's terms restrict — Cloudflare's
free plan must not serve mostly video — so storing it at the edge is a decision
each source makes, never what a new video inherits. Today only the website's
media (`apps/website/media`, the showcase film) opts in.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Generic asset mirror, on every host: plugins declare a mirror via defineAssetMirror({ source, service, remoteBaseUrl }) — every file pinned by sha256 (defineAssetMirrorSource, core), the remote a base URL typed against the hosts its external service declares (integrations/billing), so a mirror cannot name an undeclared host; GET /api/asset-mirror/:id/:file (and /:id/:dir/:file) downloads each pinned file through the service's client on its first request, keeps it only if its bytes hash to the pin (else 502), into the assetMirrorFiles data-files root and serves it same-origin thereafter — offline-capable after one warm-up on the desktop (the computer's disk, shared by every worktree), once per browser profile in a browser host (its data-files store, kept in the host's storage).
- Server:
  - Contributes: `data-files.root-location` "infra.asset-mirror"
  - Uses:
    - `infra/endpoints.rawEndpointHandler`
    - `infra/paths/data-files.defineFileRoot`
    - `integrations/billing.CallNotSentError`
  - Exports (types):
    - `AssetMirror`
    - `AssetMirrorPrewarm`
    - `MirrorRemoteBase`
    - `MirrorService`
  - Exports (values):
    - `assetMirrorFiles`
    - `defineAssetMirror`
    - `defineAssetMirrorPrewarm`
  - Routes:
    - `GET /api/asset-mirror/:id/:file`
    - `GET /api/asset-mirror/:id/:dir/:file`
- Machine:
  - Uses: `infra/paths/data-files.FileRootLocation`
- Core:
  - Uses:
    - `framework/tooling/collected-dir.defineCollectedDir`
    - `infra/endpoints.assetBase`
    - `infra/endpoints.AssetBase`
    - `infra/endpoints.assetPath`
    - `infra/endpoints.AssetPath`
    - `infra/endpoints.blob`
    - `infra/endpoints.defineEndpoint`
  - Exports (types):
    - `AssetMirrorSource`
    - `CollectedEntry`
    - `MirrorRemote`
    - `VideoAtCdn`
  - Exports (values):
    - `assetMirrorBase`
    - `assetMirrorFile`
    - `assetMirrorPrewarmCollectedDir`
    - `AssetPinMismatchError`
    - `cachedFileSegments`
    - `cdnCacheControlFor`
    - `defineAssetMirrorSource`
    - `downloadPinnedFile`
    - `getMirroredFile`
    - `getMirroredNestedFile`
    - `mirroredFileUrl`
    - `pinOf`
    - `verifyPinnedBytes`
- Cross-plugin:
  - Imported by:
    - `apps/sonata/audio/piano`
    - `apps/sonata/audio/soundfont`
    - `apps/website/media`
    - `infra/asset-mirror/bundle`
    - `ui/icons/emoji`
- Sub-plugins:
  - **`bundle`** [exempt] — The asset mirror's release bundle, host-only: runAssetMirrorPrewarm (cli/, for ./equin release) downloads every prewarm-declared file of a composition's closure into a release bundle, and…

<!-- AUTOGENERATED:END -->
