import { defineDep } from "@plugins/infra/plugins/deps/deps";
import { download } from "@plugins/infra/plugins/deps/plugins/download/deps";
import { huggingFaceModelsService } from "../../core";
import { SMART_TURN_MODEL_DEP_ID } from "../../core";

/** Pipecat's Smart Turn v3 (BSD-2-Clause, not gated), at one commit. */
const REPO =
  "https://huggingface.co/pipecat-ai/smart-turn-v3/resolve/f766f81d3cfdf7737ac64aad813d91bbfd56bf93";

/**
 * Smart Turn v3.2's weights, sha256-pinned: the fp32 ONNX export, which the
 * host reads its weights out of (`engines/smart_turn.py` runs the network on
 * MLX — onnxruntime has no wheel for the host's Python). The fp32 file, not
 * the 8 MB int8 one: the int8 verdicts differ from fp32 by up to 0.74 on the
 * same audio (measured on 78 windows, 2026-12-18), and upstream reports
 * fp32 as the more accurate.
 */
export const smartTurnModelDep = defineDep({
  id: SMART_TURN_MODEL_DEP_ID,
  owner: "media/speech",
  description:
    "Smart Turn v3.2 (Pipecat, fp32 ONNX weights): on-device end-of-turn detection for voice mode — does the speaker sound finished?",
  sizeHint: "≈32 MB",
  source: download({
    service: huggingFaceModelsService,
    files: [
      {
        name: "smart-turn-v3.2-gpu.onnx",
        url: `${REPO}/smart-turn-v3.2-gpu.onnx`,
        sha256:
          "ab8dc64b88713f90b571c15b714bd1330e6c883cad8763dacf65c9376dc539be",
      },
    ],
  }),
  updates: {
    none: "a pinned model: moved by hand when a better one is chosen",
  },
});
