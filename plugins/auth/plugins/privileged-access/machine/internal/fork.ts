import { ExcludeFromFork } from "@plugins/database/plugins/admin/server";
import {
  _mainWriteGate,
  _mainWriteWatch,
  _privilegedApproverChanges,
  _privilegedApprovers,
  _privilegedAudit,
  _privilegedGrants,
  _privilegedPermissionLevels,
} from "../../server/internal/tables";

const mainOnly = (what: string) =>
  `main's own ${what} (the gate runs on main alone): a worktree fork would show main's as its own, and its passkeys were made for main's host`;

/** Every table of this plugin is main's alone: none is copied into a worktree's fork. */
export const forkExclusions = [
  ExcludeFromFork({ table: _mainWriteWatch, reason: mainOnly("watch list") }),
  ExcludeFromFork({ table: _privilegedGrants, reason: mainOnly("grants") }),
  ExcludeFromFork({
    table: _privilegedApprovers,
    reason: mainOnly("approver passkeys"),
  }),
  ExcludeFromFork({ table: _privilegedAudit, reason: mainOnly("audit") }),
  ExcludeFromFork({
    table: _privilegedApproverChanges,
    reason: mainOnly("applied approver changes"),
  }),
  ExcludeFromFork({
    table: _privilegedPermissionLevels,
    reason: mainOnly("raised permission levels"),
  }),
  ExcludeFromFork({ table: _mainWriteGate, reason: mainOnly("gate switch") }),
];
