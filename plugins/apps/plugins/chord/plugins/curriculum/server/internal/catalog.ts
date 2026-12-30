import { db } from "@plugins/database/server";
import type { ChordToken } from "@plugins/apps/plugins/chord/plugins/song-index/core";
import { loadReadyIndexIdentity } from "@plugins/apps/plugins/chord/plugins/song-index/server";
import { listedTokens, type Catalog, type CatalogState } from "../../core";
import { requestCatalogBuild } from "./build-catalog-job";
import {
  catalogCodeDigest,
  readCatalogStamp,
  readStoredCatalog,
  type CatalogStamp,
} from "./stored-catalog";

// ── Reading the catalog ──────────────────────────────────────────────────────
//
// A backend never builds it: `chord.catalog.build` does, in a child, and
// stores it (`build-catalog-job.ts`). Here it is one row, ~75 KB, decoded once
// per process and per stored build — so a restart costs a few ms, not the
// whole index. A read that finds no catalog of this index, or one folded by
// other code, asks for a build; the row it writes pushes the readers.

type Held = {
  stamp: CatalogStamp;
  catalog: Catalog;
  listed: ReadonlySet<ChordToken>;
};

let held: Held | null = null;

/**
 * The catalog of the index as it stands: `not-ready` while the index is not
 * loaded or its catalog not built yet (seconds after a load) — never an empty
 * catalog in its place.
 */
export async function loadCatalogState(): Promise<CatalogState> {
  const ready = await readyCatalog();
  return ready === null
    ? { kind: "not-ready" }
    : { kind: "ready", catalog: ready.catalog };
}

/** The set of chords some track lists, or `not-ready` while there is no catalog. */
export type ListedChordsState =
  { kind: "not-ready" } | { kind: "ready"; listed: ReadonlySet<ChordToken> };

/**
 * Every chord some track lists — the complement is what the Rare joker
 * answers. `not-ready` while there is no catalog, never an empty set.
 */
export async function loadListedChords(): Promise<ListedChordsState> {
  const ready = await readyCatalog();
  return ready === null
    ? { kind: "not-ready" }
    : { kind: "ready", listed: ready.listed };
}

/**
 * Whether any track lists this chord — when it does not, the Rare joker is its
 * right answer. Throws while there is no catalog: a round is dealt from the
 * catalog, so a round being judged means it was ready a moment ago.
 */
export async function isListedChord(token: ChordToken): Promise<boolean> {
  const ready = await readyCatalog();
  if (ready === null) {
    throw new Error(
      `isListedChord(${token}): the song index is not loaded or its catalog not built, so nothing says whether this chord is listed`,
    );
  }
  return ready.listed.has(token);
}

async function readyCatalog(): Promise<Held | null> {
  const indexKey = await loadReadyIndexIdentity();
  if (indexKey === null) return null;
  const stamp = await readCatalogStamp(db, indexKey);
  if (stamp?.codeDigest !== (await catalogCodeDigest())) {
    await requestCatalogBuild(indexKey);
  }
  if (stamp === null) return null;
  if (
    held?.stamp.indexKey === stamp.indexKey &&
    held.stamp.codeDigest === stamp.codeDigest
  ) {
    return held;
  }
  const stored = await readStoredCatalog(db, indexKey);
  if (stored === null) return null;
  held = { ...stored, listed: listedTokens(stored.catalog) };
  return held;
}
