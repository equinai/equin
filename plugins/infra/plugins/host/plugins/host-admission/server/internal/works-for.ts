import type { AppPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import {
  WorksForMarkerSchema,
  type WorksForMarker,
} from "@plugins/infra/plugins/host/plugins/host-admission/core";
import { worksForDir } from "../../data-dirs";
import { listMarkers, publishMarker, type HeldMarker } from "./markers";

/**
 * Say that this process, and everything under it, works for `forPid`, until
 * `release()` (or death). Publish it before starting what it runs, so that work
 * is not read under this process's own parent.
 */
export async function publishWorksFor(
  forPid: number,
  dir: AppPath = worksForDir.path,
): Promise<HeldMarker> {
  return await publishMarker(dir, WorksForMarkerSchema, {
    v: 1,
    pid: process.pid,
    forPid,
  });
}

/**
 * Every live process that works for one it does not descend from. A marker of
 * another version is left out: its process is then read by its kernel parent.
 */
export async function listWorksFor(
  dir: AppPath = worksForDir.path,
): Promise<WorksForMarker[]> {
  return await listMarkers(dir, WorksForMarkerSchema);
}
