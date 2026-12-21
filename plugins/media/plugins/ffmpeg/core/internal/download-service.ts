import { declareDownloadService } from "@plugins/integrations/plugins/billing/core";

/**
 * Martin Riedl's ffmpeg build server, which publishes static macOS release
 * builds; the pinned one is downloaded from it. Declared in core, so the
 * barrel that lists it need not load the deps engine; listed in the catalogue
 * by this plugin's machine barrel.
 */
export const ffmpegBuildsService = declareDownloadService({
  id: "ffmpeg-builds",
  provider: "martin-riedl",
  account: "anonymous",
  hosts: ["ffmpeg.martin-riedl.de"],
  consoleUrl: "https://ffmpeg.martin-riedl.de/",
  cost: {
    free: "A volunteer's public build server, downloaded anonymously: no account, nothing billed.",
  },
  limits: {
    none: "The build server publishes no limit; the pinned build's two files are downloaded once into the deps cache.",
  },
});
