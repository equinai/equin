import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { ExternalService } from "@plugins/integrations/plugins/billing/server";
import { githubDownloadsService } from "../core";

export default {
  description:
    "The download installer kind of infra/deps: download({ service, files: [{ name, url, sha256 }], derive? }) (its deps barrel) declares a dependency on pinned files downloaded from a declared download service (declareDownloadService, integrations/billing — every url typed against its hosts) — identity = every url + sha256 plus derive.version — fetched with curl into env/<name>.part (progress in the install log), sha256-checked and renamed, then optionally post-processed in place by derive.run; downloadedFile(ready, name) is the path of one of them. Its server barrel lists the github-downloads download service (public GitHub repositories' release assets and raw files, which githubReleaseDownload and every download from GitHub fetch) in the external-service catalogue.",
  contributions: [ExternalService(githubDownloadsService)],
} satisfies ServerPluginDefinition;
