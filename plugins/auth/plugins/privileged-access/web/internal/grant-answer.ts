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
import { clickWhileNoPasskey } from "./permission-words";

/** The canonical statement approving `grant` now on this page's site. */
function statementOf(grant: PrivilegedGrantRow): string {
  return canonicalJson(grantStatement(grant, new Date(), pageSite()));
}

/** What approving calls on the server. */
interface ApprovePorts {
  approve(body: ApproveGrantBody): Promise<unknown>;
  bootstrap(body: NewPasskey & { label: string }): Promise<unknown>;
}

/**
 * Approve `grant`: sign its statement with a primary passkey (the first
 * Approve makes one), or — for a permission that allows it (main's own), with
 * no passkey anywhere and none possible here — the plain click D11 allows.
 */
async function approveFlow(
  grant: PrivilegedGrantRow,
  primaries: readonly string[],
  ports: ApprovePorts,
): Promise<void> {
  const site = pageSite();
  const statement = statementOf(grant);
  let credentialIds = primaries;
  if (credentialIds.length === 0) {
    const platform = await hasPlatformAuthenticator();
    // Every other permission needs a signature (a box verifies it itself;
    // live account writes are Touch ID by design).
    if (!platform && clickWhileNoPasskey(grant)) {
      await ports.approve({ statement, proof: { kind: "click" } });
      return;
    }
    // The first Approve makes the passkey (one touch), then signs. Without
    // Touch ID, whichever passkey the browser offers (the Mac password, a
    // password manager's).
    const made = await createPasskey({
      userName: `equin main (${site.rpId})`,
      displayName: "equin main approver",
      ...(platform ? { attachment: "platform" as const } : {}),
      excludeCredentialIds: [],
    });
    await ports.bootstrap({
      ...made,
      label: platform ? "This Mac (Touch ID)" : "First passkey",
    });
    credentialIds = [made.credentialId];
  }
  const proof = await signStatement(statement, credentialIds);
  await ports.approve({ statement, proof });
}

/**
 * Answering one waiting request, as every surface that offers Approve / Deny
 * reads it (the request's card, the health report's row): not available on
 * this host, the approvers not known yet or unreadable, or ready — `approve`
 * runs the passkey ceremony (a failure is a toast, never a rejection), `deny`
 * tells the agent, with the user's note when there is one. `firstPasskey`:
 * no approver exists yet, so this Approve also makes the passkey.
 */
export type GrantAnswer =
  | { kind: "unavailable"; message: string }
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | {
      kind: "ready";
      firstPasskey: boolean;
      approve: () => Promise<void>;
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
  const toast = useToast();
  if (approve.kind === "unavailable")
    return { kind: "unavailable", message: approve.message };
  if (deny.kind === "unavailable")
    return { kind: "unavailable", message: deny.message };
  return foldResource<typeof approvers, GrantAnswer>(approvers, {
    loading: () => ({ kind: "loading" }),
    error: (err) => ({ kind: "error", message: err.message }),
    ready: (rows) => {
      const primaries = rows
        .filter((a) => a.role === "primary")
        .map((a) => a.credentialId);
      return {
        kind: "ready",
        firstPasskey: primaries.length === 0,
        approve: async () => {
          try {
            await approveFlow(grant, primaries, {
              approve: (body) =>
                approve.mutateAsync({ params: { grantId: grant.id }, body }),
              bootstrap: (body) => bootstrap.mutateAsync({ body }),
            });
          } catch (err) {
            toast({
              type: "main-write-approval",
              category: "confirmations",
              variant: "error",
              title: "Not approved",
              description: err instanceof Error ? err.message : String(err),
            });
          }
        },
        deny: async (note) => {
          await deny.mutateAsync({
            params: { grantId: grant.id },
            body: note === undefined || note.trim() === "" ? {} : { note },
          });
        },
      };
    },
  });
}
