import { defineIdKind, type IdOf } from "@plugins/ids/core";

/**
 * A recorded piano session. Minted by the recorder (`rust/src/recorder.rs`,
 * `mint_id`) in this kind's stamped shape, never here.
 */
export const pianoSessionIdKind = defineIdKind({
  prefix: "piano",
  label: "Piano session",
});

export type PianoSessionId = IdOf<typeof pianoSessionIdKind>;
