import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { rawEndpointHandler } from "@plugins/infra/plugins/endpoints/server";
import { getMirroredFile, getMirroredNestedFile } from "../core";
import { handleMirror } from "./internal/handle-mirror";

export {
  defineAssetMirror,
  type AssetMirror,
  type MirrorRemoteBase,
  type MirrorService,
} from "./internal/mirror";
export {
  defineAssetMirrorPrewarm,
  type AssetMirrorPrewarm,
} from "./internal/prewarm";
export { assetMirrorFiles } from "./internal/roots";

export default {
  description:
    "Generic asset mirror, on every host: plugins declare a mirror via defineAssetMirror({ source, service, remoteBaseUrl }) — every file pinned by sha256 (defineAssetMirrorSource, core), the remote a base URL typed against the hosts its external service declares (integrations/billing), so a mirror cannot name an undeclared host; GET /api/asset-mirror/:id/:file (and /:id/:dir/:file) downloads each pinned file through the service's client on its first request, keeps it only if its bytes hash to the pin (else 502), into the assetMirrorFiles data-files root and serves it same-origin thereafter — offline-capable after one warm-up on the desktop (the computer's disk, shared by every worktree), once per browser profile in a browser host (its data-files store, kept in the host's storage).",
  httpRoutes: {
    [getMirroredFile.route]: rawEndpointHandler(getMirroredFile, handleMirror),
    [getMirroredNestedFile.route]: rawEndpointHandler(
      getMirroredNestedFile,
      handleMirror,
    ),
  },
} satisfies ServerPluginDefinition;
