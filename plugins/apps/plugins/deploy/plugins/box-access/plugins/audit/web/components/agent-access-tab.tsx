import { useMemo, type ReactNode } from "react";
import {
  useLive,
  FieldPresentation,
  type LiveSnapshotResult,
} from "@plugins/network/plugins/live/web";
import { ResourceErrorInline } from "@plugins/network/plugins/live/plugins/live-state/web";
import { Loading } from "@plugins/primitives/plugins/loading/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Button } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { RelativeTime } from "@plugins/primitives/plugins/relative-time/web";
import {
  DataView,
  defineDataView,
} from "@plugins/primitives/plugins/data-view/web";
import { IdChip } from "@plugins/active-data/plugins/id-chip/web";
import {
  SiteCard,
  SiteCardBody,
} from "@plugins/apps/plugins/deploy/plugins/deployments/web";
import { deployments } from "@plugins/apps/plugins/deploy/plugins/deployments/core";
import type { Server } from "@plugins/apps/plugins/deploy/plugins/servers/web";
import {
  AGENT_ACCESS_TAB_ATTRIBUTION,
  AUDIT_NO_SESSION,
  AUDIT_START_UNREAD,
  agentAccessAudit,
  auditCommandRow,
  type AgentAccessAudit,
  type AuditCommand,
} from "../../core";

// Marker scraped by codegen (data-views.generated.ts). Must live in web/**.
const AUDIT_VIEW = defineDataView("deploy.box-access.audit");

/** A command as the DataView's row: the read's command with its start as a Date. */
interface AuditRow extends Omit<AuditCommand, "startedAtMs"> {
  startedAt: Date;
}

/** Who a command's `INSPECT_CONVERSATION` names, in words where it is no id. */
function ConversationCell({
  conversation,
}: {
  conversation: string;
}): ReactNode {
  switch (conversation) {
    case AGENT_ACCESS_TAB_ATTRIBUTION:
      return <Text tone="muted">This tab's read</Text>;
    case "-":
      return <Text tone="muted">No conversation</Text>;
    case "unattributed":
      return <Text tone="muted">Unattributed (raw ssh)</Text>;
    case AUDIT_NO_SESSION:
      return <Text tone="muted">Outside an inspect-key session</Text>;
    case AUDIT_START_UNREAD:
      return <Text tone="muted">Session older than this read</Text>;
    default:
      return <IdChip id={conversation} />;
  }
}

/** How the audit's fields present, in every list of the row kind. */
export const auditCommandPresentation = FieldPresentation.Register({
  owner: auditCommandRow,
  fields: {
    startedAt: { width: "9rem" },
    command: {
      width: "minmax(0,1fr)",
      cell: (command, row) =>
        row.outcome === "refused" ? (
          <Text tone="muted" className="truncate" title={command}>
            {`Refused: ${command}`}
          </Text>
        ) : (
        <span
          className="truncate font-mono"
          title={row.commandCut ? `${command}…` : command}
        >
          {command}
        </span>
      ),
    },
    tier: { width: "7rem" },
    grant: {
      width: "11rem",
      cell: (grant) => (grant === null ? null : <IdChip id={grant} />),
      drawnValue: (grant) => grant,
    },
    sql: {
      width: "minmax(0,1fr)",
      cell: (sql, row) =>
        row.sqlState === "not-recorded" ? (
          <Text tone="muted">
            Not recorded: the server's scripts predate the query audit
          </Text>
        ) : row.sqlState === "missing" ? (
          <Text tone="muted">
            {row.tier === "1"
              ? "Calls inspect-sql; no query recorded"
              : "Calls site-sql; no query recorded"}
          </Text>
        ) : sql === null ? null : (
          <span
            className="truncate font-mono"
            title={row.sqlCut ? `${sql}…` : sql}
          >
            {sql}
          </span>
        ),
    },
    conversation: {
      width: "14rem",
      cell: (conversation) => <ConversationCell conversation={conversation} />,
    },
    outcome: { width: "8rem" },
    writer: { width: "9rem" },
    exitCode: { width: "5rem", visible: false },
    durationMs: { width: "6rem" },
    stdoutBytes: { width: "6rem" },
  },
});

/**
 * **Agent access** — every command agents ran on this site's box: as the
 * read-only account `equin-inspect` (tier 1, `./equin box run|sql`) and
 * inside the tier-2 / tier-3 windows the user opened (`--tier 2|3`, each row
 * linked to its grant), read back from the box's own journal with the inspect
 * key when the tab opens and on Refresh. The box is the record: nothing is
 * copied here. The record is the server's: this tab reads its site's server.
 */
export function AgentAccessTab({
  deploymentId,
}: {
  deploymentId: string;
}): ReactNode {
  const deployment = useLive(deployments, { id: deploymentId });
  if (deployment.status === "loading") {
    return <Loading variant="rows" count={4} label="Reading the site…" />;
  }
  if (deployment.status === "error") {
    return (
      <ResourceErrorInline
        variant="block"
        subject="the site"
        error={deployment.error}
        refetch={deployment.refetch}
      />
    );
  }
  if (!deployment.found) {
    return <Text tone="muted">{`No deployment ${deploymentId}.`}</Text>;
  }
  return <SiteAgentAccess serverId={deployment.row.serverId} />;
}

function SiteAgentAccess({ serverId }: { serverId: string }): ReactNode {
  const audit = useLive(agentAccessAudit, { serverId });
  return (
    <SiteCard
      title="Agent access"
      trailing={
        <Button variant="outline" onClick={() => audit.refresh()}>
          Refresh
        </Button>
      }
    >
      <SiteCardBody>
        <Text variant="caption" tone="muted">
          Commands agents ran on this site's server — read-only as
          equin-inspect, and inside the site and root windows you opened with a
          passkey — from the server's own audit (journald), with every query
          they ran.
        </Text>
        <AuditState audit={audit} subject="this site's agent access audit" />
      </SiteCardBody>
    </SiteCard>
  );
}

/**
 * The **Agent access** section of a server's page: the same record as a
 * site's tab, read by server — so a machine that hosts no site (enrolled with
 * `./equin box enroll`) has a place where it is read. Its Refresh is in the
 * body, not the header: the section reads the box only while it is open.
 */
export function ServerAgentAccessSection({
  server,
}: {
  server: Server;
}): ReactNode {
  const audit = useLive(agentAccessAudit, { serverId: server.id });
  return (
    <Stack gap="sm">
      <Stack direction="row" align="center" gap="md">
        <Fill>
          <Text variant="caption" tone="muted">
            Commands agents ran on this server — read-only as equin-inspect, and
            inside the site and root windows you opened with a passkey — from
            the server's own audit (journald), with every query they ran.
          </Text>
        </Fill>
        <Button variant="outline" onClick={() => audit.refresh()}>
          Refresh
        </Button>
      </Stack>
      <AuditState audit={audit} subject="this server's agent access audit" />
    </Stack>
  );
}

function AuditState({
  audit,
  subject,
}: {
  audit: LiveSnapshotResult<AgentAccessAudit>;
  subject: string;
}): ReactNode {
  if (audit.status === "loading") {
    return (
      <Loading variant="rows" count={4} label="Reading the server's audit…" />
    );
  }
  if (audit.status === "error") {
    return (
      <ResourceErrorInline
        variant="block"
        subject={subject}
        error={audit.error}
        refetch={audit.refetch}
      />
    );
  }
  if (audit.data.kind === "unreadable") {
    return <Text tone="muted">{audit.data.message}</Text>;
  }
  return <AgentAccessAuditList audit={audit.data} />;
}

function ReadLine({
  audit,
}: {
  audit: Extract<AgentAccessAudit, { kind: "read" }>;
}): ReactNode {
  return (
    <Text variant="caption" tone="muted">
      {`${audit.serverName} · read `}
      <RelativeTime date={new Date(audit.readAtMs)} />
    </Text>
  );
}

export function AgentAccessAuditList({
  audit,
}: {
  audit: Extract<AgentAccessAudit, { kind: "read" }>;
}): ReactNode {
  const rows = useMemo<AuditRow[]>(
    () =>
      audit.commands.map(({ startedAtMs, ...rest }) => ({
        ...rest,
        startedAt: new Date(startedAtMs),
      })),
    [audit.commands],
  );
  return (
    <Stack gap="sm">
      <ReadLine audit={audit} />
      <DataView<AuditRow>
        rows={rows}
        collection={auditCommandRow}
        rowKey={(r) => r.id}
        storageKey={AUDIT_VIEW}
        views={["table"]}
        searchPlaceholder="Search commands"
        searchAccessor={(r) =>
          `${r.command} ${r.sql ?? ""} ${r.conversation} ${r.grant ?? ""}`
        }
        emptyState={<>No agent has run a command on this server yet.</>}
      />
      {audit.skippedEntries > 0 ? (
        <Text variant="caption" tone="muted">
          {`${audit.skippedEntries} journal ${audit.skippedEntries === 1 ? "entry" : "entries"} of an unexpected shape skipped.`}
        </Text>
      ) : null}
      {audit.windowFull && audit.oldestAtMs !== null ? (
        <Text variant="caption" tone="muted">
          {
            "The newest commands only: the server holds older ones, from before "
          }
          <RelativeTime date={new Date(audit.oldestAtMs)} />
          {
            " (./equin box run 'journalctl -t equin-inspect -t equin-window' reads them)."
          }
        </Text>
      ) : null}
    </Stack>
  );
}
