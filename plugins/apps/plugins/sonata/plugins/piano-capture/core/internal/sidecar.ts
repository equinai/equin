import { z } from "zod";
import { pianoSessionIdKind } from "./id-kind";

/** Why a session ended: 3 minutes without a note, the piano gone, or a recorder that died and finished it at its next start. */
export const END_REASONS = ["silence", "disconnect", "recovered"] as const;

const instant = z.iso.datetime().transform((s) => new Date(s));

/**
 * The `.json` the recorder writes beside each `.mid` (`rust/src/store.rs`,
 * `Sidecar`). The files are the record; the table is an index of these.
 */
export const PianoSessionSidecarSchema = z.object({
  id: pianoSessionIdKind.schema,
  startedAt: instant,
  endedAt: instant,
  durationMs: z.number().int().nonnegative(),
  source: z.string(),
  noteCount: z.number().int().positive(),
  pitchLow: z.number().int().min(0).max(127),
  pitchHigh: z.number().int().min(0).max(127),
  pedalChanges: z.number().int().nonnegative(),
  endReason: z.enum(END_REASONS),
  recorderVersion: z.string(),
});

export type PianoSessionSidecar = z.infer<typeof PianoSessionSidecarSchema>;
