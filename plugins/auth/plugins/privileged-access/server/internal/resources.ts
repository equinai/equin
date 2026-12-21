import { db } from "@plugins/database/server";
import {
  serveCollection,
  serveValue,
} from "@plugins/network/plugins/live/server";
import {
  mainWriteGate,
  mainWriteWatch,
  privilegedApprovers,
  privilegedAudit,
  privilegedGrants,
  privilegedPermissions,
} from "../../core";
import { permissionInfos } from "./levels";
import {
  _mainWriteGate,
  _mainWriteWatch,
  _privilegedApprovers,
  _privilegedAudit,
  _privilegedGrants,
  _privilegedPermissionLevels,
} from "./tables";

export const mainWriteWatchServed = serveCollection(mainWriteWatch, {
  from: _mainWriteWatch,
});
export const privilegedGrantsServed = serveCollection(privilegedGrants, {
  from: _privilegedGrants,
});
export const privilegedApproversServed = serveCollection(privilegedApprovers, {
  from: _privilegedApprovers,
});
export const privilegedAuditServed = serveCollection(privilegedAudit, {
  from: _privilegedAudit,
});
export const mainWriteGateServed = serveCollection(mainWriteGate, {
  from: _mainWriteGate,
});

/** The declared permissions (code, so fixed for this process) with the user's raises (rows). */
export const privilegedPermissionsServed = serveValue(privilegedPermissions, {
  source: "db",
  reads: {
    tables: [_privilegedPermissionLevels],
    reason: "each declared permission with the user's raise, if any",
  },
  loader: () => permissionInfos(db),
});
