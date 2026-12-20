import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { IdKinds } from "@plugins/ids/server";
import { ConfigV2, watchConfig } from "@plugins/config_v2/server";
import {
  attachImageRequestEndpoint,
  igcIdKind,
  igrIdKind,
  imageGenConfig,
  imgIdKind,
  trashGeneratedImageEndpoint,
} from "../core";
import {
  imageGenResourceContributions,
  imageGenSpendServed,
} from "./internal/resources";
import {
  handleAttachImageRequest,
  handleTrashGeneratedImage,
  imageTrashSource,
} from "./internal/endpoints";
import { imageGenCollectJob, imageGenExpireJob } from "./internal/service";

export {
  ImageRequestRefusedError,
  REQUEST_DEADLINE_MS,
  RUN_TIMEOUT_MS,
  assertConversationExists,
  createImageRequest,
  createImageRequests,
  generateImageAnswerOf,
  recordImageRequests,
  requestModel,
  requestSettings,
  runImageRequest,
  settledOutcome,
} from "./internal/service";
export {
  RequestNotSettledError,
  awaitRequestSettled,
  readImageRequest,
} from "./internal/settle-wait";
export type { RequestRow as ImageRequestRow } from "./internal/store";
export type {
  CreatedImageRequest,
  CreatedImageRequests,
  ImageRequestCaller,
  ImageVariantInput,
  MadeImage,
  NewImageRequest,
  NewImageRequests,
  RecordedImage,
  RecordedImageSend,
  RecordedVariant,
  RunOutcome,
  RunQueue,
  SettingsInput,
} from "./internal/service";
export { ImageBudgetExceededError, monthSpendUsd } from "./internal/store";
export {
  generatedImagesServed,
  imageGenSpendServed,
  imageRequestsServed,
} from "./internal/resources";
export { _imageGenImages, _imageGenRequests } from "./internal/tables";

export default {
  description:
    "Image records, portable half: the igr / img / igc id kinds, the image_gen_requests and image_gen_images tables (bytes as linked attachments) served as image-gen.requests and image-gen.images (the gallery), the month's spend (image-gen.spend), the image-gen config (default model preference, monthly budget — $20), and the one generation path: createImageRequests (one request per (model, settings) variant, several linked as one comparison — igc — whose whole estimate is reserved at once; createImageRequest for one) (model, settings fit, references, budget reservation, origin rule, pending rows, expiry) and runImageRequest (claim, provider call, attachments, settle, conversation attachments); recordImageRequests records a send whose images were made elsewhere (a fixture's) through those same steps — at its own time, under its own ids, each request settled with its images as a provider's answer; generateImageAnswerOf, the generate_image summary of a done run; a request the provider hands off keeps its ticket on the running row and is settled by the image-gen.collect job (each collect enqueueing the next until the provider answers), every settle NOTIFYing image_gen_request_settled, which awaitRequestSettled waits on (the generate_image tool, for a handed-off request). The Studio's endpoints: attach and trash (POST /api/image-gen/requests and the image-gen.run supervised job each made request is queued on — handed in as the required RunQueue — are the machine half's: generating needs the computer's accounts, and this half stays portable) (DELETE moves an image to infra/trash — source image-gen-images — a trashed image stays a row of image-gen.images — out of every read unless it filters on trashed, resolved by id — through infra/trash's trashableServe; restore clears the flags, purge deletes the row).",
  contributions: [
    IdKinds.Kind({ kind: igrIdKind }),
    IdKinds.Kind({ kind: imgIdKind }),
    IdKinds.Kind({ kind: igcIdKind }),
    ConfigV2.Register({ descriptor: imageGenConfig }),
    ...imageGenResourceContributions,
  ],
  httpRoutes: {
    [attachImageRequestEndpoint.route]: handleAttachImageRequest,
    [trashGeneratedImageEndpoint.route]: handleTrashGeneratedImage,
  },
  register: [imageGenExpireJob, imageGenCollectJob, imageTrashSource],
  onReady: async () => {
    // The spend's budget is config: a change recomputes every month read.
    // Watched for the process's life.
    watchConfig(imageGenConfig, () => {
      imageGenSpendServed.notifyEverySubscribed();
    });
  },
} satisfies ServerPluginDefinition;
