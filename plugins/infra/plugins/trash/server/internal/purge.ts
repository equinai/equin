import { defineRetention } from "@plugins/infra/plugins/retention/server";
import { _trashEntries } from "./tables";
import { getTrashSource } from "./registry";
import type { TrashEntry } from "../../core";

// 30-day grace period, Notion-style: long enough to notice a bad delete, short
// enough to bound growth (the {kind:"ttl"} growth bound covers `trash_entries`
// AND, transitively, every source's soft-deleted domain rows — purge is where
// they are finally hard-deleted).
const TRASH_TTL_DAYS = 30;

/**
 * Purge a set of expired entries, each through its own source. Every source gets
 * its turn before a failure is thrown, so one that refuses an entry (a damaged
 * page forest) cannot keep the others' content past its term night after night.
 */
export async function purgeEntries(rows: readonly TrashEntry[]): Promise<void> {
  const bySource = new Map<string, TrashEntry[]>();
  for (const entry of rows) {
    const group = bySource.get(entry.sourceId);
    if (group) group.push(entry);
    else bySource.set(entry.sourceId, [entry]);
  }
  const failures: unknown[] = [];
  for (const [sourceId, entries] of bySource) {
    try {
      const source = getTrashSource(sourceId);
      if (!source) {
        throw new Error(
          `[trash] purge: no trash source registered for "${sourceId}" — cannot destroy its ${entries.length} expired entr${entries.length === 1 ? "y" : "ies"}`,
        );
      }
      await source.purge(entries);
    } catch (err) {
      failures.push(err);
    }
  }
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) {
    throw new AggregateError(
      failures,
      `[trash] purge failed for ${failures.length} sources: ${failures.map(String).join("; ")}`,
    );
  }
}

/**
 * The nightly purge: `beforeDelete` runs each source's `purge` over its expired
 * entries (destroy hooks + hard-delete the domain roots — the FK cascades fire
 * here, intended), then the sweep deletes the ledger rows. `perWorktree`
 * because `trash_entries` (like the page data it references) lives in the
 * per-worktree DB fork. An unregistered source is a LOUD throw: the sweep
 * aborts, rows survive to the next tick, and the misconfiguration surfaces
 * instead of silently stranding unrestorable domain rows.
 */
export const trashPurge = defineRetention({
  table: _trashEntries,
  column: "deletedAt",
  ttlDays: TRASH_TTL_DAYS,
  perWorktree: true,
  beforeDelete: purgeEntries,
});
