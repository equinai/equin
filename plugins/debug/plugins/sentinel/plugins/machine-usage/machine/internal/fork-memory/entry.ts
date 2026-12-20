import { renameSync, writeFileSync } from "node:fs";
import { z } from "zod";
import {
  joinAppPath,
  type AppPath,
} from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import { hashHex } from "@plugins/packages/plugins/string-hash/core";
import { readFileSync } from "@plugins/packages/plugins/timed-fs/core";
import { readProcRusageSync } from "@plugins/packages/plugins/proc-rusage/core";
import {
  createForkTreeMeter,
  FORK_TREE_METER_CODE,
  type ForkTreeMeter,
  type KnownWalk,
} from "./fork-tree-meter";
import { readProcRegion, regionPageBytes } from "./proc-regions";
import type { MainToWorkerFrame, WorkerToMainFrame } from "./protocol";

// The fork-memory worker: walks the Postgres tree's VM regions off the
// backend's event loop (the kernel counts each region's pages synchronously —
// ~1.6 s for a whole cluster at moderate load, 4.6 s at load ~50, before the
// meter's template skip and change cache). One meter for the worker's life,
// so a backend whose footprint did not move since the last reading is not
// walked again — and the meter starts from the walks file the previous
// worker left (a backend restart), so neither is it after a restart. Lean
// closure: bun:ffi, the rusage binding, the pure meter.

declare const self: Worker;

const WALKS_FILE = "walks.json";

/**
 * Whose walks a file holds: the meter's code and the region decoder's (a fixed
 * struct offset changes what a walk counted). Another's file is not read.
 */
const WALKS_CODE = hashHex(
  `${FORK_TREE_METER_CODE}\n${String(readProcRegion)}`,
);

/** Read first, alone: the walks are parsed only from a file this meter's code wrote. */
const WalksHeaderSchema = z.object({ meter: z.string() });

const WalksSchema = z.object({
  walks: z.array(
    z.object({
      pid: z.number(),
      stamp: z.object({ startedAt: z.number(), footprintBytes: z.number() }),
      privatePages: z.number(),
      sharedObjects: z.array(z.tuple([z.number(), z.number()])),
    }),
  ),
});

/** What the walks file held for this worker. */
type KnownWalksRead =
  | { kind: "read"; walks: KnownWalk[] }
  /** No file yet, or another meter's code wrote it: one full walk. */
  | { kind: "none" }
  /**
   * Written whole through a rename but not fsynced, so a crash can leave it
   * empty or cut: one full walk, and the reading rewrites it. Thrown, it
   * would fail every reading of every worker for good — nothing but a
   * reading rewrites the file.
   */
  | { kind: "unreadable"; file: string; reason: string };

function readKnownWalks(dir: AppPath): KnownWalksRead {
  const file = joinAppPath(dir, WALKS_FILE);
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT")
      return { kind: "none" };
    throw err;
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (err) {
    return { kind: "unreadable", file, reason: `not JSON (${String(err)})` };
  }
  const header = WalksHeaderSchema.safeParse(json);
  if (!header.success)
    return { kind: "unreadable", file, reason: "it names no meter" };
  if (header.data.meter !== WALKS_CODE) return { kind: "none" };
  // The same meter's code wrote it: a shape that does not parse is a bug.
  return { kind: "read", walks: WalksSchema.parse(json).walks };
}

/** The walks a new meter starts from; an unreadable file said in the backend's log. */
function knownWalks(dir: AppPath): KnownWalk[] {
  const read = readKnownWalks(dir);
  switch (read.kind) {
    case "read":
      return read.walks;
    case "none":
      return [];
    case "unreadable":
      console.error(
        `[machine-usage] fork-memory walks file ${read.file}: ${read.reason}; walking every process again`,
      );
      return [];
  }
}

function writeKnownWalks(dir: AppPath, walks: KnownWalk[]): void {
  const file = joinAppPath(dir, WALKS_FILE);
  // Per process: every backend's worker writes the one file.
  const tmp = joinAppPath(dir, `${WALKS_FILE}.${process.pid}.tmp`);
  writeFileSync(tmp, JSON.stringify({ meter: WALKS_CODE, walks }));
  renameSync(tmp, file);
}

let meter: ForkTreeMeter | null = null;

function meterFor(walksDir: AppPath): ForkTreeMeter {
  meter ??= createForkTreeMeter({
    readRegion: readProcRegion,
    readStamp: (pid) => {
      const r = readProcRusageSync(pid);
      return r.kind === "read"
        ? {
            startedAt: r.startedNs,
            footprintBytes: r.memory.physFootprintBytes,
          }
        : null;
    },
    pageBytes: regionPageBytes(),
    known: knownWalks(walksDir),
  });
  return meter;
}

function post(frame: WorkerToMainFrame): void {
  self.postMessage(frame);
}

self.onmessage = (event: MessageEvent<MainToWorkerFrame>) => {
  const frame = event.data;
  try {
    const m = meterFor(frame.walksDir);
    const bytes = [...m.measure(frame.trees)];
    writeKnownWalks(frame.walksDir, m.walks());
    post({ type: "measured", id: frame.id, bytes });
  } catch (err) {
    // Answered, not swallowed: the request rejects with it on the backend.
    post({
      type: "failed",
      id: frame.id,
      error: err instanceof Error ? (err.stack ?? err.message) : String(err),
    });
  }
};
