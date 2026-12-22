import { z } from "zod";
import { defineSupervisedJob } from "@plugins/infra/plugins/jobs/plugins/supervised-job/server";
import { defineLogSink } from "@plugins/primitives/plugins/log-channels/server";
import { ImageProviderList } from "@plugins/media/plugins/image-gen/plugins/providers/server";
import { igrIdKind } from "../../core";
import { runImageRequest } from "../../server";

const RequestJobInput = z.object({ requestId: igrIdKind.schema });

// The run's transcript, at `logs/image-gen.jsonl` of the backend that
// supervises it (the child's own output, tailed).
const imageGenLog = defineLogSink({
  id: "image-gen",
  description:
    "Image generation runs: each request's provider call in its detached child (image-gen.run) — the request, its model and how it ended.",
});

/**
 * Runs a request — every request, the Studio's and a `generate_image` call's
 * (enqueued in the request's own transaction, handed to `createImageRequests`
 * as its `RunQueue`) — in a detached child
 * (`./equin supervised-exec image-gen.run`), so the provider call outlives
 * the backend that asked for it: a main switch mid-generation no longer cuts
 * a paid call (2026-12-09 19:20 UTC: a generate_image call held a switch's
 * drain 20 s, its answer lost). The tool only waits on the request's settle.
 *
 * One attempt, locked by request: a second claim finds the run open and does
 * nothing, and `runImageRequest`'s claim (`queued` → `running`) is the guard
 * that no request ever reaches its provider twice. A child that dies leaves
 * the request `running`; its expiry settles it.
 */
export const imageGenRunJob = defineSupervisedJob({
  name: "image-gen.run",
  description:
    "Generates the images a person or an agent asked for, calling the image provider and storing the results.",
  input: RequestJobInput,
  channel: imageGenLog,
  activity: { title: "Generate images", doing: "Generating" },
  acrossSwitch: {
    finish:
      "it settles one image request from its provider's answer: the rows are right whichever commit's code wrote them, and the images were paid for — cutting the run would lose them",
  },
  lock: (input) => input.requestId,
  // Its child starts this plugin, what it imports, and every image provider:
  // the run reaches its provider through `imageProviders()`.
  async run(input, { log, read }) {
    const providers = read(ImageProviderList);
    log(`request ${input.requestId}: running (${providers.length} providers)`);
    const outcome = await runImageRequest(
      input.requestId,
      new AbortController().signal,
    );
    log(`request ${input.requestId}: ${outcome.kind}`);
  },
});
