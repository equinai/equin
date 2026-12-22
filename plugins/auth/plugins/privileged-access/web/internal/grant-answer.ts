import { useEndpointMutation } from "@plugins/infra/plugins/endpoints/web";
import { useLive } from "@plugins/network/plugins/live/web";
import { foldResource } from "@plugins/network/plugins/live/plugins/live-state/web";
import { useToast } from "@plugins/shell/plugins/notifications/web";
import {
  approveGrant,
  bootstrapApprover,
  canonicalJson,
  denyGrant,
  grantStatement,
  privilegedApprovers,
  type ApproveGrantBody,
  type PrivilegedGrantRow,
} from "../../core";
import {
  createPasskey,
  hasPlatformAuthenticator,
  pageSite,
  signStatement,
  type NewPasskey,
} from "./webauthn";
import { usePermission, type PermissionRead } from "./registry";

/** The canonical statement approving `grant` now on this page's site. */
function statementOf(grant: PrivilegedGrantRow): string {
  return canonicalJson(grantStatement(grant, new Date(), pageSite()));
}

/**
 * What Approve does, once clicked:
 * - `click` — an `approved` grant: the click is the approval;
 * - `touch-id` — a signed one: one signature by any of these passkeys;
 * - `first-passkey` — a signed one while main has none: make it, then sign.
 *   `clickAllowed`: with no authenticator in this browser either, the plain
 *   click its permission allows (D11; the server decides).
 */
export type Ceremony =
  | { kind: "click" }
  | { kind: "touch-id"; credentialIds: readonly string[] }
  | { kind: "first-passkey"; clickAllowed: boolean };

/** Approve's words for a ceremony, wherever it is offered. */
export function approveLabel(
  ceremony: Ceremony["kind"],
  always: boolean,
): string {
  switch (ceremony) {
    case "click":
      // Beside "Always allow", the one-time answer reads as its pair.
      return always ? "Allow" : "Approve";
    case "touch-id":
      return "Approve with Touch ID";
    case "first-passkey":
      return "Approve (sets up Touch ID)";
  }
}

/** What approving calls on the server. */
interface ApprovePorts {
  approve(body: ApproveGrantBody): Promise<unknown>;
  bootstrap(body: NewPasskey & { label: string }): Promise<unknown>;
}

/** Approve `grant` by its ceremony. The statement says the same at every level: what, who asked, why, until when. */
export async function approveFlow(
  grant: PrivilegedGrantRow,
  ceremony: Ceremony,
  ports: ApprovePorts,
): Promise<void> {
  const statement = statementOf(grant);
  const click = () => ports.approve({ statement, proof: { kind: "click" } });
  const sign = async (credentialIds: readonly string[]) => {
    const proof = await signStatement(statement, credentialIds);
    await ports.approve({ statement, proof });
  };
  switch (ceremony.kind) {
    case "click":
      await click();
      return;
    case "touch-id":
      await sign(ceremony.credentialIds);
      return;
    case "first-passkey": {
      const platform = await hasPlatformAuthenticator();
      if (!platform && ceremony.clickAllowed) {
        await click();
        return;
      }
      // The first Approve makes the passkey (one touch), then signs. Without
      // Touch ID, whichever passkey the browser offers (the Mac password, a
      // password manager's).
      const made = await createPasskey({
        userName: `equin main (${pageSite().rpId})`,
        displayName: "equin main approver",
        ...(platform ? { attachment: "platform" as const } : {}),
        excludeCredentialIds: [],
      });
      await ports.bootstrap({
        ...made,
        label: platform ? "This Mac (Touch ID)" : "First passkey",
      });
      await sign([made.credentialId]);
    }
  }
}

/** "Always allow" `grant`: a click, whatever else approving could be. */
async function alwaysFlow(
  grant: PrivilegedGrantRow,
  approve: ApprovePorts["approve"],
): Promise<void> {
  await approve({
    statement: statementOf(grant),
    proof: { kind: "click", always: true },
  });
}

/** Whether a click may answer `grant` for good: only one a click approves, of a permission that offers it. */
export function offersAlways(
  grant: Pick<PrivilegedGrantRow, "level">,
  permission: PermissionRead,
): boolean {
  return (
    grant.level === "approved" &&
    permission.kind === "declared" &&
    permission.info.always
  );
}

/** A ceremony, or why it is not known yet. */
type CeremonyRead =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; ceremony: Ceremony };

/**
 * Which ceremony approves `grant`: its own level first. The approvers matter
 * only to a signed one, and its permission's click fallback only while there
 * is no approver.
 */
export function ceremonyFor(
  grant: Pick<PrivilegedGrantRow, "level">,
  approvers: { kind: "ready"; primaries: readonly string[] } | Unread,
  permission: PermissionRead,
): CeremonyRead {
  if (grant.level === "approved")
    return { kind: "ready", ceremony: { kind: "click" } };
  if (approvers.kind !== "ready") return approvers;
  if (approvers.primaries.length > 0)
    return {
      kind: "ready",
      ceremony: { kind: "touch-id", credentialIds: approvers.primaries },
    };
  if (permission.kind === "loading" || permission.kind === "error")
    return permission;
  return {
    kind: "ready",
    ceremony: {
      kind: "first-passkey",
      clickAllowed:
        permission.kind === "declared" && permission.info.clickWhileNoPasskey,
    },
  };
}

type Unread = { kind: "loading" } | { kind: "error"; message: string };

/**
 * Answering one waiting request, as every surface that offers Approve / Deny
 * reads it (the request's card, the health report's row): not available on
 * this host, what approving takes not known yet or unreadable, or ready —
 * `approve` runs the ceremony (a failure is a toast, never a rejection),
 * `deny` tells the agent, with the user's note when there is one.
 */
export type GrantAnswer =
  | { kind: "unavailable"; message: string }
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | {
      kind: "ready";
      ceremony: Ceremony["kind"];
      approve: () => Promise<void>;
      /** "Always allow", or null where it is not offered: a click, for every agent from now on. */
      always: (() => Promise<void>) | null;
      deny: (note?: string) => Promise<void>;
    };

export function useGrantAnswer(grant: PrivilegedGrantRow): GrantAnswer {
  const approve = useEndpointMutation(approveGrant, {
    meta: { suppressError: true },
  });
  const deny = useEndpointMutation(denyGrant);
  const bootstrap = useEndpointMutation(bootstrapApprover, {
    meta: { suppressError: true },
  });
  const approvers = useLive(privilegedApprovers);
  const permission = usePermission(grant.permission);
  const toast = useToast();
  if (approve.kind === "unavailable")
    return { kind: "unavailable", message: approve.message };
  if (deny.kind === "unavailable")
    return { kind: "unavailable", message: deny.message };
  const read = ceremonyFor(
    grant,
    foldResource<typeof approvers, Parameters<typeof ceremonyFor>[1]>(
      approvers,
      {
        loading: () => ({ kind: "loading" }),
        error: (err) => ({ kind: "error", message: err.message }),
        ready: (rows) => ({
          kind: "ready",
          primaries: rows
            .filter((a) => a.role === "primary")
            .map((a) => a.credentialId),
        }),
      },
    ),
    permission,
  );
  if (read.kind !== "ready") return read;
  // Which answers a click has is the registry's to say.
  if (grant.level === "approved" && permission.kind === "loading")
    return { kind: "loading" };
  const { ceremony } = read;
  const send = (body: ApproveGrantBody) =>
    approve.mutateAsync({ params: { grantId: grant.id }, body });
  const orToast = async (title: string, answering: Promise<void>) => {
    try {
      await answering;
    } catch (err) {
      toast({
        type: "main-write-approval",
        category: "confirmations",
        variant: "error",
        title,
        description: err instanceof Error ? err.message : String(err),
      });
    }
  };
  return {
    kind: "ready",
    ceremony: ceremony.kind,
    approve: () =>
      orToast(
        "Not approved",
        approveFlow(grant, ceremony, {
          approve: send,
          bootstrap: (body) => bootstrap.mutateAsync({ body }),
        }),
      ),
    always: offersAlways(grant, permission)
      ? () => orToast("Always allow did not finish", alwaysFlow(grant, send))
      : null,
    deny: async (note) => {
      await deny.mutateAsync({
        params: { grantId: grant.id },
        body: note === undefined || note.trim() === "" ? {} : { note },
      });
    },
  };
}
