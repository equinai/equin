import { expect, test } from "bun:test";
import {
  pianoSessionIdKind,
  PianoSessionSidecarSchema,
  type PianoSessionId,
  type PianoSessionSidecar,
} from "../../core";
import { reconcileWith } from "./reconcile";

const ID_A = pianoSessionIdKind.parse("piano-1800000000-aaaaaa");
const ID_B = pianoSessionIdKind.parse("piano-1800000100-bbbbbb");

function sidecar(id: string): PianoSessionSidecar {
  // As `rust/src/store.rs` writes it.
  return PianoSessionSidecarSchema.parse({
    id,
    startedAt: "2027-01-15T08:00:00.000Z",
    endedAt: "2027-01-15T08:00:12.500Z",
    durationMs: 12_500,
    source: "YAMAHA TC3 MIDI",
    noteCount: 40,
    pitchLow: 40,
    pitchHigh: 80,
    pedalChanges: 12,
    endReason: "silence",
    recorderVersion: "0.1.0",
  });
}

async function run(
  disk: Record<string, string>,
  rows: { id: PianoSessionId; path: string }[],
) {
  const read: string[] = [];
  const upserted: string[] = [];
  const removed: string[] = [];
  await reconcileWith({
    listSidecars: async () => Object.keys(disk),
    readSidecar: async (p) => {
      read.push(p);
      return sidecar(disk[p]!);
    },
    listIndexed: async () => rows,
    upsert: async (s) => void upserted.push(`${s.sidecar.id} ${s.midPath}`),
    remove: async (ids) => void removed.push(...ids),
  });
  return { read, upserted, removed };
}

test("indexes a new session and never re-reads a known one", async () => {
  const r = await run({ "/p/a.json": ID_A, "/p/b.json": ID_B }, [
    { id: ID_A, path: "/p/a.mid" },
  ]);
  expect(r.read).toEqual(["/p/b.json"]);
  expect(r.upserted).toEqual([`${ID_B} /p/b.mid`]);
  expect(r.removed).toEqual([]);
});

test("removes the row of a session whose files are gone", async () => {
  const r = await run({ "/p/a.json": ID_A }, [
    { id: ID_A, path: "/p/a.mid" },
    { id: ID_B, path: "/p/b.mid" },
  ]);
  expect(r.removed).toEqual([ID_B]);
});

test("a moved session is re-pointed, not removed", async () => {
  const r = await run({ "/new/a.json": ID_A }, [
    { id: ID_A, path: "/old/a.mid" },
  ]);
  expect(r.upserted).toEqual([`${ID_A} /new/a.mid`]);
  expect(r.removed).toEqual([]);
});
