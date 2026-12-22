import { transient } from "@plugins/primitives/plugins/kept-state/core";
import { useState, type ReactElement } from "react";
import { useEndpointMutation } from "@plugins/infra/plugins/endpoints/web";
import { useLive } from "@plugins/network/plugins/live/web";
import { foldResource } from "@plugins/network/plugins/live/plugins/live-state/web";
import {
  DataView,
  defineDataView,
  fieldOverrides,
  liveDataSource,
} from "@plugins/primitives/plugins/data-view/web";
import {
  Button,
  Input,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { Switch } from "@plugins/primitives/plugins/css/plugins/switch/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Placeholder } from "@plugins/primitives/plugins/css/plugins/placeholder/web";
import { Loading } from "@plugins/primitives/plugins/loading/web";
import { RelativeTime } from "@plugins/primitives/plugins/relative-time/web";
import { useToast } from "@plugins/shell/plugins/notifications/web";
import { NotedView } from "@plugins/auth/plugins/privileged-access/plugins/noted/web";
import {
  changeApprovers,
  GATE_ROW_ID,
  mainWriteGate,
  privilegedApprovers,
  privilegedAudit,
  privilegedGrants,
  setMainWriteEnforce,
  type ApproverRole,
  type PrivilegedApproverRow,
  type PrivilegedGrantRow,
} from "../../core";
import { approversChangeStatement } from "../internal/approvers-change";
import { createPasskey, pageSite, signStatement } from "../internal/webauthn";
import { GrantCard } from "./grant-card";
import { MainWriteWatchView } from "./main-write-watch-view";
import { PermissionSettings } from "../slots";
import { PermissionsView } from "./permissions-view";

const GRANTS = defineDataView("settings.privileged-access.grants");
const APPROVERS = defineDataView("settings.privileged-access.approvers");
const AUDIT = defineDataView("settings.privileged-access.audit");

const grantsSource = liveDataSource(privilegedGrants, {
  surface: GRANTS,
  searchable: ["reason", "conversationId"],
});
const approversSource = liveDataSource(privilegedApprovers, {
  surface: APPROVERS,
  searchable: ["label"],
});
const auditSource = liveDataSource(privilegedAudit, {
  surface: AUDIT,
  searchable: ["detail"],
});

const grantOverrides = fieldOverrides(privilegedGrants, {
  requestedAt: {
    cell: (r) => <RelativeTime date={r.requestedAt} />,
    width: "7rem",
  },
  expiresAt: {
    cell: (r) =>
      r.expiresAt === null ? "—" : <RelativeTime date={r.expiresAt} />,
    width: "7rem",
  },
});

const GRANT_VIEW_OPTIONS = {
  list: {
    detail: (r: PrivilegedGrantRow) => <GrantCard key={r.id} grantId={r.id} />,
    detailOnActivate: true,
    frame: "fold",
    detailExclusive: true,
    lines: 1,
  },
} as const;

const auditOverrides = fieldOverrides(privilegedAudit, {
  at: { cell: (r) => <RelativeTime date={r.at} />, width: "7rem" },
});

function useFailureToast(): (title: string, err: unknown) => void {
  const toast = useToast();
  return (title, err) =>
    toast({
      type: "privileged-access",
      category: "confirmations",
      variant: "error",
      title,
      description: err instanceof Error ? err.message : String(err),
    });
}

/** Settings → Permissions: the gate's switch, requests and grants, the declared permissions, approver passkeys, the audit, the Noted log and the watch list. */
export function PrivilegedAccessView(): ReactElement {
  return (
    <Stack gap="lg">
      <GateSwitch />
      <Section title="Requests">
        What agents asked you for, newest first. Open one to approve or deny it,
        or to close it while it is open and see what was done under it.
      </Section>
      <DataView<PrivilegedGrantRow>
        source={grantsSource}
        overrides={grantOverrides}
        views={["list", "table"]}
        defaultView="list"
        viewOptions={GRANT_VIEW_OPTIONS}
        emptyState="No agent has asked for a permission"
      />
      <Section title="What agents may ask for">
        Each permission this app declares, and what approving one takes. A click
        stops an accident; one that always takes Touch ID also stops an agent
        that would fake the click. You can ask for Touch ID on one that takes a
        click, never the reverse.
      </Section>
      <PermissionsView />
      <PermissionSettings.Section.Render>
        {(section) => <section.component />}
      </PermissionSettings.Section.Render>
      <Approvers />
      <Section title="Audit">
        Approvers added and removed, requests answered, permissions closed or
        raised, and every write main counted under one. It lives in main's
        database: complete, not tamper-proof.
      </Section>
      <DataView
        source={auditSource}
        overrides={auditOverrides}
        views={["table"]}
        defaultView="table"
        emptyState="Nothing yet"
      />
      <NotedView />
      <MainWriteWatchView />
    </Stack>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: string;
}): ReactElement {
  return (
    <Stack gap="xs">
      <Text as="h2" variant="heading">
        {title}
      </Text>
      <Text as="p" variant="caption" tone="muted">
        {children}
      </Text>
    </Stack>
  );
}

function GateSwitch(): ReactElement {
  const gate = useLive(mainWriteGate, { id: GATE_ROW_ID });
  const set = useEndpointMutation(setMainWriteEnforce);
  if (gate.status === "loading")
    return <Loading variant="block" className="h-16 w-full" />;
  if (gate.status === "error")
    return <Placeholder tone="error">{gate.error.message}</Placeholder>;
  const enforce = gate.found && gate.row.enforce;
  return (
    <Stack gap="xs">
      <Stack direction="row" gap="sm" align="center">
        <Switch
          checked={enforce}
          onCheckedChange={(next) => {
            void set.mutateAsync({ body: { enforce: next } });
          }}
          aria-labelledby="main-write-enforce-label"
          data-testid="main-write-enforce"
        />
        <Text as="h2" variant="heading" id="main-write-enforce-label">
          Refuse changes to main that don't come from your browser
        </Text>
      </Stack>
      <Text as="p" variant="caption" tone="muted">
        {enforce
          ? "On: an agent's curl, a script or the CLI writing to main is refused unless you approved a window for it. Your browsers are never affected."
          : "Off (watch mode): such writes still run, and are listed below. Turn it on once nothing legitimate shows up there."}
      </Text>
    </Stack>
  );
}

const ROLE_LABEL: Record<ApproverRole, string> = {
  primary: "approves",
  recovery: "recovery only",
};

type ChangeApprovers = (args: {
  body: {
    statement: string;
    added?: {
      label: string;
      clientDataJSON: string;
      authenticatorData: string;
    };
    proof: Awaited<ReturnType<typeof signStatement>>;
  };
}) => Promise<unknown>;

/** Make a passkey and add it, signed by one of `rows`. */
async function addPasskey(
  rows: readonly PrivilegedApproverRow[],
  role: ApproverRole,
  label: string,
  send: ChangeApprovers,
): Promise<void> {
  const typed = label.trim();
  const name =
    typed !== ""
      ? typed
      : role === "recovery"
        ? "Recovery passkey"
        : "Another device";
  const made = await createPasskey({
    userName: `equin main ${ROLE_LABEL[role]} (${pageSite().rpId})`,
    displayName: name,
    excludeCredentialIds: rows.map((r) => r.credentialId),
  });
  const statement = approversChangeStatement(
    `Add the passkey "${name}" (${ROLE_LABEL[role]})`,
    {
      add: { credentialId: made.credentialId, publicKey: made.publicKey, role },
    },
  );
  const proof = await signStatement(
    statement,
    rows.map((r) => r.credentialId),
  );
  await send({
    body: {
      statement,
      added: {
        label: name,
        clientDataJSON: made.clientDataJSON,
        authenticatorData: made.authenticatorData,
      },
      proof,
    },
  });
}

/** Remove `target`, signed by any approver (the target itself last). */
async function removePasskey(
  rows: readonly PrivilegedApproverRow[],
  target: PrivilegedApproverRow,
  send: ChangeApprovers,
): Promise<void> {
  const statement = approversChangeStatement(
    `Remove the passkey "${target.label}"`,
    { remove: target.credentialId },
  );
  const proof = await signStatement(
    statement,
    rows
      .filter((r) => r.credentialId !== target.credentialId)
      .concat(target)
      .map((r) => r.credentialId),
  );
  await send({ body: { statement, proof } });
}

function Approvers(): ReactElement {
  const read = useLive(privilegedApprovers);
  const change = useEndpointMutation(changeApprovers, {
    meta: { suppressError: true },
  });
  const failed = useFailureToast();
  const [label, setLabel] = useState("");
  const add =
    (rows: readonly PrivilegedApproverRow[], role: ApproverRole) => () =>
      addPasskey(rows, role, label, change.mutateAsync).then(
        () => setLabel(""),
        (err: unknown) => failed("Passkey not added", err),
      );
  const remove =
    (rows: readonly PrivilegedApproverRow[], target: PrivilegedApproverRow) =>
    () =>
      removePasskey(rows, target, change.mutateAsync).catch((err: unknown) =>
        failed("Passkey not removed", err),
      );
  return (
    <Stack gap="sm">
      <Section title="Approvers">
        The passkeys that approve a request that takes Touch ID. The first is
        made by your first Approve (Touch ID). Adding or removing one takes an
        existing one's signature; a recovery passkey (Proton Pass) can only do
        that.
      </Section>
      {foldResource(read, {
        loading: () => <Loading variant="block" className="h-16 w-full" />,
        error: (err) => <Placeholder tone="error">{err.message}</Placeholder>,
        ready: (rows) => (
          <Stack gap="sm">
            <DataView<PrivilegedApproverRow>
              source={approversSource}
              overrides={fieldOverrides(privilegedApprovers, {
                addedAt: {
                  cell: (r) => <RelativeTime date={r.addedAt} />,
                  width: "7rem",
                },
                lastUsedAt: {
                  cell: (r) =>
                    r.lastUsedAt === null ? (
                      "never"
                    ) : (
                      <RelativeTime date={r.lastUsedAt} />
                    ),
                  width: "7rem",
                },
                rpId: {
                  cell: (r) => (
                    <Button variant="ghost" onClick={remove(rows, r)}>
                      Remove
                    </Button>
                  ),
                  label: "",
                  width: "6rem",
                },
              })}
              views={["table"]}
              defaultView="table"
              emptyState="None yet: your first Approve makes one"
            />
            {rows.length > 0 && (
              <Stack direction="row" gap="sm" align="center">
                <Input
                  keep={transient(
                    "a passkey's name: typed just before it is made",
                  )}
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="Name of the new passkey"
                  aria-label="Name of the new passkey"
                />
                <Button variant="secondary" onClick={add(rows, "recovery")}>
                  Add a recovery passkey
                </Button>
                <Button variant="secondary" onClick={add(rows, "primary")}>
                  Add an approving passkey
                </Button>
              </Stack>
            )}
          </Stack>
        ),
      })}
    </Stack>
  );
}
