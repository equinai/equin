import { AgentOutputFolderError } from "@plugins/infra/plugins/launcher/plugins/agent-output/core";
import { recordingsFolder } from "./recordings";
import { saveRecordingJob } from "./save-job";
import { listUploadIds } from "./upload-store";

/**
 * Give every recording in the Recordings folder a save job when none is
 * coming: one started before saves were jobs (2026-11-26), or whose job a
 * lost queue dropped. Run once a serving backend has settled; each job then
 * saves its recording or waits for it, like one queued at create.
 */
export async function queueOrphanedSaves(): Promise<void> {
  let folder: string;
  try {
    folder = await recordingsFolder();
  } catch (err) {
    // An Agent output folder that cannot be used names no Recordings folder:
    // nothing to sweep, and a backend's boot must not fail on a setting. The
    // next recording's create answers with the error itself.
    if (err instanceof AgentOutputFolderError) return;
    throw err;
  }
  const ids = await listUploadIds(folder);
  if (ids.length === 0) return;
  const coming = await saveRecordingJob.inFlight(ids);
  for (const id of ids)
    if (!coming.has(id)) await saveRecordingJob.enqueue({ id, folder });
}
