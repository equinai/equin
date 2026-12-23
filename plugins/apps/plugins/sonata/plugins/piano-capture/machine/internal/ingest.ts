import { join } from "node:path";
import { inArray } from "drizzle-orm";
import { db } from "@plugins/database/server";
import {
  defineFileWatcher,
  type FileWatcher,
} from "@plugins/infra/plugins/file-watcher/server";
import { runTracked } from "@plugins/infra/plugins/runtime-profiler/core";
import { defineWarmup } from "@plugins/infra/plugins/warmup/server";
import { createCoalescer } from "@plugins/packages/plugins/coalesce/core";
import { readFile, scanGlob } from "@plugins/packages/plugins/timed-fs/core";
import { PianoSessionSidecarSchema } from "../../core";
import { pianoSessionsDir } from "../../data-dirs";
import { _pianoSessions } from "../../server";
import { reconcileWith, type IndexedSession } from "./reconcile";

// The recorder (a login service) writes files and knows nothing of the
// database; each backend indexes them into its own. The `.json` is written
// last, so one that exists has its `.mid`.

export const pianoSessionsWatcher = defineFileWatcher({
  name: "sonata.piano-sessions",
  description:
    "Lists a recorded piano session the moment the recorder saves it.",
  extensions: [".json"],
});

async function upsert({ sidecar, midPath }: IndexedSession): Promise<void> {
  const row = {
    startedAt: sidecar.startedAt,
    endedAt: sidecar.endedAt,
    durationMs: sidecar.durationMs,
    noteCount: sidecar.noteCount,
    pedalChanges: sidecar.pedalChanges,
    source: sidecar.source,
    endReason: sidecar.endReason,
    pitchLow: sidecar.pitchLow,
    pitchHigh: sidecar.pitchHigh,
    path: midPath,
  };
  await db
    .insert(_pianoSessions)
    .values({ id: sidecar.id, ...row })
    .onConflictDoUpdate({ target: _pianoSessions.id, set: row });
}

const passes = createCoalescer({
  name: "sonata.piano-sessions-ingest",
  run: () =>
    runTracked("sonata:piano-sessions-ingest", () =>
      reconcileWith({
        listSidecars: async () => {
          const found: string[] = [];
          for await (const rel of scanGlob("*/*/*.json", {
            cwd: pianoSessionsDir.path,
          }))
            found.push(join(pianoSessionsDir.path, rel));
          return found;
        },
        readSidecar: async (path) =>
          PianoSessionSidecarSchema.parse(
            JSON.parse(await readFile(path, "utf8")),
          ),
        listIndexed: () =>
          db
            .select({ id: _pianoSessions.id, path: _pianoSessions.path })
            .from(_pianoSessions),
        upsert,
        remove: async (ids) => {
          await db
            .delete(_pianoSessions)
            .where(inArray(_pianoSessions.id, ids));
        },
      }),
    ),
});

/** The boot catch-up: what was recorded or removed while this backend was down. */
export const pianoSessionsCatchUp = defineWarmup({
  name: "sonata.piano-sessions-catch-up",
  description: "Lists the piano sessions recorded while this server was down.",
  scope: "worktree",
  run: () => passes.run(),
});

let watcher: FileWatcher | null = null;

export async function startIngest(): Promise<void> {
  if (watcher) return;
  watcher = await pianoSessionsWatcher.start({
    dirs: [await pianoSessionsDir.ensure()],
    onChange: () => passes.run(),
    onLost: () => passes.run(),
  });
}

export async function stopIngest(): Promise<void> {
  if (!watcher) return;
  await watcher.stop();
  watcher = null;
}
