/**
 * Sound that is not speech, as the surface tells it: the microphone hears
 * something well above the room (rain, keys, a door, music) while the voice
 * detector hears no voice in it. Nothing of it reaches the recogniser (the
 * host gives it silence in its place), so no words come and no turn is sent;
 * the surface says so instead of staying a bare "Listening", so a pause with
 * noise around is never a mystery.
 */

/** Sound with no voice for this long reads as noise (a voice's onset is caught well within it). */
export const NOISE_AFTER_MS = 400;

/** Noise stops reading as noise this long after the last sound. */
export const NOISE_FADES_MS = 1_000;

export interface SoundTimes {
  /** `performance.now()` of the last loud frame, and of the first one since the last voice. */
  lastSoundAt: number;
  soundSince: number;
  /** Of the last chunk the voice detector heard as speech. */
  lastVoiceAt: number;
}

/**
 * Whether what is heard now is sound that is not speech, and when that may
 * change by time alone (null: only a new frame can change it).
 */
export function hearsNoise(
  t: SoundTimes,
  now: number,
): { noise: boolean; recheckAt: number | null } {
  const sounding = now - t.lastSoundAt < NOISE_FADES_MS;
  const noVoice = t.lastVoiceAt < t.soundSince;
  if (!sounding || !noVoice) return { noise: false, recheckAt: null };
  if (now - t.soundSince >= NOISE_AFTER_MS)
    return { noise: true, recheckAt: t.lastSoundAt + NOISE_FADES_MS };
  return { noise: false, recheckAt: t.soundSince + NOISE_AFTER_MS };
}
