import { useLive } from "@plugins/network/plugins/live/web";
import { foldResource } from "@plugins/network/plugins/live/plugins/live-state/web";
import {
  privilegedPermissions,
  type PermissionInfo,
  type PrivilegedGrantRow,
} from "../../core";

/**
 * What the registry says about one grant's permission: not read yet,
 * unreadable, not declared by any plugin of this build (a grant asked before
 * its plugin left: the row keeps its own words), or its entry.
 */
export type PermissionRead =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "undeclared" }
  | { kind: "declared"; info: PermissionInfo };

/** The declared permission `id`, read live. */
export function usePermission(id: string): PermissionRead {
  const read = useLive(privilegedPermissions);
  return foldResource<typeof read, PermissionRead>(read, {
    loading: () => ({ kind: "loading" }),
    error: (err) => ({ kind: "error", message: err.message }),
    ready: (all) => {
      const info = all.find((p) => p.id === id);
      return info === undefined
        ? { kind: "undeclared" }
        : { kind: "declared", info };
    },
  });
}

/** Whether main counts and audits each write made under a grant of it. */
export function recordsWrites(permission: PermissionRead): boolean {
  return (
    permission.kind === "declared" && permission.info.recorded === "writes"
  );
}

const writesSoFar = (n: number) => `${n} write${n === 1 ? "" : "s"}`;

/** What Close now does not do at once, or null: a grant the launcher applies stays with the turn already running. */
export function closeNote(permission: PermissionRead): string | null {
  return permission.kind === "declared" && permission.info.atNextStart
    ? "A running turn keeps it until it ends"
    : null;
}

/** Where what happens under the grant is kept, as one line; null while the registry is not read. */
export function recordedLine(
  grant: Pick<PrivilegedGrantRow, "state" | "writes">,
  permission: PermissionRead,
): string | null {
  switch (permission.kind) {
    case "loading":
      return null;
    case "error":
      return `Not known: ${permission.message}`;
    case "undeclared":
      return "Not known: no plugin of this build declares it";
    case "declared": {
      const { recorded } = permission.info;
      if (recorded === null) return "Its request and its answer, in the audit";
      if (recorded !== "writes") return recorded.elsewhere;
      return grant.state === "open"
        ? `${writesSoFar(grant.writes)} so far, each in the audit`
        : "Every write, in the audit";
    }
  }
}
