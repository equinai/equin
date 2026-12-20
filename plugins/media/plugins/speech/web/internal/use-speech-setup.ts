import {
  useDepSetup,
  type DepSetup,
} from "@plugins/infra/plugins/deps/plugins/setup/web";
import { speechEngine, speechEngineDeps } from "../../core";

/**
 * Whether an engine can run on this machine, read from its dependencies
 * (infra/deps/setup's `DepSetup`; `absent.sizeHint` is the engines' own
 * size when nothing is installed yet).
 */
export type SpeechSetup = DepSetup;

/**
 * Whether the dependencies of `engineIds` (one engine, or several a caller
 * uses together — voice mode's ear hears with one and judges turns with
 * another) are installed, and `install()` — the user's opt-in, asking for
 * every one (the model's included), which marks them kept. The fold and the
 * install are infra/deps/setup's `useDepSetup`.
 */
export function useSpeechSetup(engineIds: string | readonly string[]): {
  setup: SpeechSetup;
  install: () => void;
} {
  const engines = (typeof engineIds === "string" ? [engineIds] : engineIds).map(
    speechEngine,
  );
  return useDepSetup(engines.flatMap(speechEngineDeps), {
    sizeHint: engines.map((e) => e.sizeHint).join(" + "),
  });
}
