import { defineDep } from "@plugins/infra/plugins/deps/deps";
import { download } from "@plugins/infra/plugins/deps/plugins/download/deps";
import { huggingFaceModelsService } from "../../core";
import { PARAKEET_MODEL_DEP_ID } from "../../core";

/** mlx-community's MLX conversion of NVIDIA Parakeet TDT 0.6B v3, at one commit. */
const REPO =
  "https://huggingface.co/mlx-community/parakeet-tdt-0.6b-v3/resolve/ed2b7e8c15f9aaa0b5772e2efb986255eaef7e15";

/** The model's config, beside its weights. */
const MODEL_CONFIG_FILE = "config.json";

/**
 * Parakeet TDT 0.6B v3's weights, sha256-pinned: the host loads them from
 * this directory and never fetches anything at run time.
 */
export const parakeetModelDep = defineDep({
  id: PARAKEET_MODEL_DEP_ID,
  owner: "media/speech",
  description:
    "Parakeet TDT 0.6B v3 (MLX weights): on-device speech-to-text for voice input",
  sizeHint: "≈2.5 GB",
  source: download({
    service: huggingFaceModelsService,
    files: [
      {
        name: MODEL_CONFIG_FILE,
        url: `${REPO}/config.json`,
        sha256:
          "f320f1292511f34ec47f513755fe20fd01dbfc09a925d42730e66059a6e1ef4c",
      },
      {
        name: "model.safetensors",
        url: `${REPO}/model.safetensors`,
        sha256:
          "05e01c7f396c298cf7d23f61da7b504adeab698f0aaeafd9c82d198625464592",
      },
    ],
    // A bound around a third-party download, not a fix for slowness: the
    // 2.5 GB weights at a modest 2 MB/s take ~21 min, past the 30-min
    // default's margin on a slower link.
    timeoutMs: 2 * 60 * 60_000,
  }),
  updates: {
    none: "a pinned model: moved by hand when a better one is chosen",
  },
});
