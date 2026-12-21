import { defineDep } from "@plugins/infra/plugins/deps/deps";
import {
  download,
  type DownloadFile,
} from "@plugins/infra/plugins/deps/plugins/download/deps";
import { huggingFaceModelsService } from "../../core";
import { PHONON_EN_MODEL_DEP_ID } from "../../core";

/** Gradium's Phonon 31M English (Apache 2.0), at one commit. */
const REPO =
  "https://huggingface.co/gradium/phonon-31m-en/resolve/0a1604157a6c659480e779361a61f809451d0d49";

/**
 * Gradium's voice catalogue for Phonon (Apache 2.0 — the repo's licence and
 * its card: "165 voices for Phonon"), at one commit. A voice is a 256 KB
 * embedding, `voices/<Gradium voice id>.safetensors`.
 */
const VOICES_REPO =
  "https://huggingface.co/gradium/phonon-voices/resolve/48cc4f312168a83651a71485b58640f09ad4bc36";

/**
 * The catalogue voices `SPEECH_VOICES` names (beyond the model's own default
 * voice), by Gradium voice id → sha256 of its file. Downloaded flat into the
 * model folder as `<id>.safetensors`, where the host looks a voice up.
 */
const PHONON_VOICE_FILES: Readonly<Record<string, string>> = {
  bXwrkHhURL1VFJdG:
    "a879938aa9a2df0a8220bdadef88137929f71e887bd91e7db205bd5fa11661d2", // Hadley
  vjFyp2BcCyTlUmYb:
    "958ea94da14f46dd48c7f64adac11ed2ad2aa45f7ccd165dfebab5272664402e", // Everly
  "4SZHfMpw-p46Ywgs":
    "6b3da6e2d796a20c51af892c482bd6509fb88267a221aff83c870843dee2a123", // Harper
  qIxlZ7Ei8KvWlyQH:
    "6e04b84d3ae8751b22bca0a4f63936f9cb648f4f2182b2d0788071ea1c0b68a1", // Preston
  "0zLApsZfVLLNaEGl":
    "dc1341c8937af5534e6bbcc5c0fc5e7c10312229b59061228074f93683fe2261", // Trevor
  d9XCyhjo4JhkHF1d:
    "eab20e4f159b48cfbc01b1885804e24f681f80e7a64f909182763a4e3361bee8", // Miles
  gfP44RlHwr2kEwk7:
    "bcc207a73b7885e45b49ab633d3377a10158292e3a7cef9cd6764ad107f1cb9b", // Bryony
  "6PWnV0Nq4wu7RVBT":
    "56494ee67d533ad227ff0dfd0b1c13ff5aa91f1ad6e596e66c2986ba3005e844", // Maeve
  "4rdlkbxRv4m3UQTW":
    "1825368996affd46d115dc77a8e3b0b07dbc375e86109f8e3db44897d842c079", // Tilly
  zUCxzrOrugTSis03:
    "ff1d0735b8b45710462b1d1f846da040f970c6eb62c7c2f36dbfb8e5bde74f1e", // Edwin
  YyKcxPG7iIgS3jsK:
    "3169d74b47a54d1eb15e4c243f56393abe9fe90c7e1c308ecf96ee67618b152a", // Hugh
};

/**
 * Phonon 31M English, sha256-pinned: the four files mlx-audio loads it from
 * (measured in the voice mode's stage 0: a folder with only these loads and
 * speaks, offline), and every catalogue voice (`core/voices.ts`) beside them.
 */
export const phononModelDep = defineDep({
  id: PHONON_EN_MODEL_DEP_ID,
  owner: "media/speech",
  description:
    "Phonon 31M English (Gradium, Apache 2.0): on-device text-to-speech for spoken replies",
  sizeHint: "≈108 MB",
  source: download({
    service: huggingFaceModelsService,
    files: [
      {
        name: "config.json",
        url: `${REPO}/config.json`,
        sha256:
          "b5d0f88353638370d94035b7d73d7d6577c0554d78f8d7ecfd40490aae39ae85",
      },
      {
        name: "model.safetensors",
        url: `${REPO}/model.safetensors`,
        sha256:
          "8a04cf833cfe69b67c2ec968b2d31244655b9accc84ade9c0ebcc176f2074607",
      },
      {
        name: "tokenizer.model",
        url: `${REPO}/tokenizer.model`,
        sha256:
          "82e4572006d64d483317074c22c368e87779640b6f3a9dcd07b7caae32b030ce",
      },
      {
        name: "default-voice.safetensors",
        url: `${REPO}/default-voice.safetensors`,
        sha256:
          "dc537478eaadc1a5257fcda2e3501ab81e14c111a5d95a5838f350db2afd0f1a",
      },
      ...Object.entries(PHONON_VOICE_FILES).map(
        ([id, sha256]): DownloadFile<"huggingface.co"> => ({
          name: `${id}.safetensors`,
          url: `${VOICES_REPO}/voices/${id}.safetensors`,
          sha256,
        }),
      ),
    ],
  }),
  updates: {
    none: "a pinned model: moved by hand when a better one is chosen",
  },
});
