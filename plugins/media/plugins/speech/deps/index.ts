// The speech host's dependencies, collected into infra/deps' registry through
// the `default` array (Debug → Dependencies, `./equin deps install <id>`).
// Nothing here is installed until the user sets up an engine.
import type { Dep } from "@plugins/infra/plugins/deps/deps";
import type { DownloadSource } from "@plugins/infra/plugins/deps/plugins/download/deps";
import { parakeetModelDep } from "./internal/parakeet-model";
import { phononModelDep } from "./internal/phonon-model";
import { sileroVadModelDep } from "./internal/silero-vad-model";
import { smartTurnModelDep } from "./internal/smart-turn-model";
import { speechPythonDep } from "./internal/speech-python";

export { speechPythonDep } from "./internal/speech-python";

/**
 * Every engine's model files (`SpeechEngine.model` names one by id): the
 * folder a model downloads into is the folder the host loads it from.
 */
export const speechModelDeps: readonly Dep<DownloadSource>[] = [
  parakeetModelDep,
  phononModelDep,
  smartTurnModelDep,
  sileroVadModelDep,
];

export default [speechPythonDep, ...speechModelDeps];
