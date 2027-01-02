/**
 * "What key is in effect, and where" — the canonical key-context resolver.
 *
 * A song's tonal centre is meaning layered on top of the notes, so the IR keeps
 * it in exactly two places: the *starting* key (`score.meta.key`) and any
 * mid-song key changes, modelled as `type:"key"` annotations. This module is the
 * single seam that reconciles those two into a beat-indexed answer, so every
 * consumer (note spelling, chord spelling, the progress-bar key flags) reads the
 * same notion of "the key here" instead of each re-deriving it.
 *
 * Pure TypeScript: no React, no framework. Imports only siblings `./types` and
 * `./helpers` (itself a leaf over `./types`).
 */
import { scoreEndBeat } from "./helpers";
import type { Annotation, KeySignature, Score } from "./types";

/**
 * A key established at a given beat (beat 0 for the starting key), tagged with
 * its provenance so readouts can show "From MIDI" (authored) vs "Auto-detected"
 * (derived). `meta.key` is authored truth by definition; annotations carry their
 * own `source`/`confidence`.
 */
export type KeyEntry = {
  beat: number;
  key: KeySignature;
  source: "authored" | "derived";
  /** [0,1] confidence for derived keys (Krumhansl correlation); undefined for authored. */
  confidence?: number;
};

/**
 * Defensive narrowing of an annotation's `unknown` data to a `KeySignature`:
 * an object with a string `tonic` and a `mode` of "major" | "minor".
 *
 * No input source declares a `KeyData` shape, so a `key` annotation's `data` is
 * typed as `unknown` and must be narrowed here rather than trusted.
 */
export function asKeySignature(a: Annotation): KeySignature | null {
  const data = a.data;
  if (typeof data !== "object" || data === null) return null;
  const { tonic, mode } = data as Record<string, unknown>;
  if (typeof tonic !== "string") return null;
  if (mode !== "major" && mode !== "minor") return null;
  return { tonic, mode };
}

/**
 * Resolve the song's key entries from the Score: the starting `meta.key` at
 * beat 0 plus every well-formed `key` annotation. If an annotation also sits at
 * beat 0 it wins over the meta starting key, so a single beat never carries two
 * conflicting entries. Returned sorted ascending by beat.
 */
export function collectKeyEntries(score: Score): KeyEntry[] {
  const byBeat = new Map<number, Omit<KeyEntry, "beat">>();

  // The starting key is authored truth by definition.
  if (score.meta.key)
    byBeat.set(0, { key: score.meta.key, source: "authored" });

  for (const a of score.annotations) {
    if (a.type !== "key") continue;
    const key = asKeySignature(a);
    if (!key) continue; // skip malformed payloads — fail quietly, not loudly here.
    // An annotation at beat 0 overrides meta.key — and carries its own source,
    // so a derived key at beat 0 (auto-detect) reads as derived, not authored.
    byBeat.set(a.start, { key, source: a.source, confidence: a.confidence });
  }

  return [...byBeat.entries()]
    .map(([beat, entry]) => ({ beat, ...entry }))
    .sort((x, y) => x.beat - y.beat);
}

/**
 * Who answers "the key in force at a beat" for many beats: the `key` of the
 * latest entry at or before it, `undefined` when none is established by then (a
 * keyless score, or a beat before the first entry). The object returned is the
 * same one for as long as the key does not change.
 */
export function keyFinder(
  score: Score,
): (beat: number) => KeySignature | undefined {
  const entries = collectKeyEntries(score);
  return (beat) => {
    // The first entry after `beat`; the one before it is in force.
    let lo = 0;
    let hi = entries.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (entries[mid]!.beat <= beat) lo = mid + 1;
      else hi = mid;
    }
    return entries[lo - 1]?.key;
  };
}

/** {@link keyFinder} for one beat. Asking for many, keep the finder. */
export function effectiveKeyAt(
  score: Score,
  beat: number,
): KeySignature | undefined {
  return keyFinder(score)(beat);
}

/**
 * The song's home key: the key in force over the most beats in all (each entry
 * lasts until the next, the last until the score's end; a key that returns adds
 * up its stretches; a tie goes to the key heard first), as its first entry — or
 * `undefined` for a keyless score.
 *
 * For a view of the WHOLE song that has no beat of its own — the chord list, a
 * vocabulary of every chord the song plays — this is the key to read it in, so
 * every row is numbered and coloured against one key. A view laid along the
 * timeline reads `effectiveKeyAt` instead, so a real modulation shows where it
 * happens. Derived from `collectKeyEntries`, so it can never name a key the
 * song's other readouts do not know.
 */
export function songKey(score: Score): KeyEntry | undefined {
  const entries = collectKeyEntries(score);
  const end = scoreEndBeat(score);
  // Per key (tonic + mode): its first entry and its total beats in force.
  const byKey = new Map<string, { first: KeyEntry; beats: number }>();
  entries.forEach((e, i) => {
    const span = Math.max(0, (entries[i + 1]?.beat ?? end) - e.beat);
    const id = `${e.key.tonic} ${e.key.mode}`;
    const known = byKey.get(id);
    if (known) known.beats += span;
    else byKey.set(id, { first: e, beats: span });
  });
  let best: { first: KeyEntry; beats: number } | undefined;
  for (const k of byKey.values()) if (!best || k.beats > best.beats) best = k;
  return best?.first;
}
