import { describe, expect, it } from "bun:test";
import { hearsNoise, NOISE_AFTER_MS, NOISE_FADES_MS } from "./sound";

describe("hearsNoise", () => {
  it("reads sound with no voice under it as noise once it lasted", () => {
    const t = { soundSince: 1000, lastSoundAt: 1500, lastVoiceAt: 0 };
    expect(hearsNoise(t, 1000 + NOISE_AFTER_MS - 1)).toEqual({
      noise: false,
      recheckAt: 1000 + NOISE_AFTER_MS,
    });
    expect(hearsNoise(t, 1000 + NOISE_AFTER_MS)).toEqual({
      noise: true,
      recheckAt: 1500 + NOISE_FADES_MS,
    });
  });

  it("is never noise once the voice detector heard speech in it", () => {
    const t = { soundSince: 1000, lastSoundAt: 2000, lastVoiceAt: 1100 };
    expect(hearsNoise(t, 2000).noise).toBe(false);
  });

  it("fades once the sound stops", () => {
    const t = { soundSince: 1000, lastSoundAt: 2000, lastVoiceAt: 0 };
    expect(hearsNoise(t, 2000 + NOISE_FADES_MS)).toEqual({
      noise: false,
      recheckAt: null,
    });
  });
});
