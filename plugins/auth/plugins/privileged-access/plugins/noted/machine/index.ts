import type { MachinePluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { ExcludeFromFork } from "@plugins/database/plugins/admin/server";
import { _privilegedNoted } from "../server/internal/tables";

export default {
  description:
    "Leaves privileged_noted out of worktree forks: the Noted log is main's own (main's drain alone writes it).",
  contributions: [
    ExcludeFromFork({
      table: _privilegedNoted,
      reason:
        "main's own Noted log (the report outbox is drained on main alone): a worktree fork would show main's as its own",
    }),
  ],
} satisfies MachinePluginDefinition;
