import type { MachinePluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { KeepInFork } from "@plugins/database/plugins/admin/server";
import { _opLogOps } from "../server/internal/tables";
import { opsHistoryServed, opsInFlightServed } from "./internal/resources";
import { usualDurationsServed } from "./internal/usual-durations";

export default {
  description:
    "The op-store live collections, desktop-only half: opsInFlight and opsHistory over the op_log_ops rows ingested from this machine's op log, and usualDurations, the medians per kind of op and phase over the last week, so a host without the computer answers them unavailable.",
  contributions: [
    KeepInFork({
      table: _opLogOps,
      reason:
        "The op history a fork's Ops pane and stats charts read, carried with main's ingest cursor so the fork resumes from it: without them a fork's first ingest reads only the live log's last 16 MB (a few days, near nothing just after a rotation).",
    }),
    ...opsInFlightServed.declare,
    ...opsHistoryServed.declare,
    ...usualDurationsServed.declare,
  ],
} satisfies MachinePluginDefinition;
