import { defineDep } from "@plugins/infra/plugins/deps/deps";
import { download } from "@plugins/infra/plugins/deps/plugins/download/deps";
import { huggingFaceModelsService } from "../../core";
import { SILERO_VAD_MODEL_DEP_ID } from "../../core";

/**
 * Silero VAD v5 (snakers4/silero-vad, MIT) as mlx-audio's conversion
 * (`mlx-community/silero-vad`, from `onnx-community/silero-vad`; not gated),
 * at one commit. The host reads its weights with safetensors and runs the
 * network in numpy (`engines/silero_vad.py`).
 */
const REPO =
  "https://huggingface.co/mlx-community/silero-vad/resolve/7bc17f22d3c0451bd3a6cd71e759b009271ff49a";

export const sileroVadModelDep = defineDep({
  id: SILERO_VAD_MODEL_DEP_ID,
  owner: "media/speech",
  description:
    "Silero VAD v5 (MIT): on-device voice detection — the recogniser hears only speech, never rain, keys or music",
  sizeHint: "≈2 MB",
  source: download({
    service: huggingFaceModelsService,
    files: [
      {
        name: "model.safetensors",
        url: `${REPO}/model.safetensors`,
        sha256:
          "185e0bc3ee2c48ce425a37209fe917a1aca22ab6b85799430dd1b4894087a8b8",
      },
    ],
  }),
  updates: {
    none: "a pinned model: moved by hand when a better one is chosen",
  },
});
