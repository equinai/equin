import type { ReactNode } from "react";
import { Button } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { useDateFormatter } from "@plugins/fields/plugins/date/plugins/format/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import {
  HealthLineView,
  HealthRequestsView,
} from "@plugins/shell/plugins/health-report/web";
import {
  conversationIdKind,
  taskIdKind,
} from "@plugins/tasks/plugins/task-ids/core";
import { privilegedGrantIdKind, type PrivilegedGrantRow } from "../../core";
import {
  RequestButtons,
  requestsTitle,
  TimeLeftBadge,
  WindowDetailView,
  windowStatus,
  windowTitle,
} from "../../web/components/open-windows-row";

const MINUTE = 60_000;
const NOW = Date.now();

/** A fixture grant: a tier-3 box window unless `over` says otherwise. */
function grant(
  n: number,
  over: Partial<Omit<PrivilegedGrantRow, "$columns">>,
): PrivilegedGrantRow {
  return {
    $columns: {},
    id: privilegedGrantIdKind.parse(`pgr-179767642${n}-phqah${n}`),
    permission: "box.window",
    level: "signed",
    title: "Tier 3 on ms-a2",
    subject: "run commands as root on ms-a2 (tier 3)",
    scope: { server: "srv-ms-a2", serverName: "ms-a2", tier: 3 },
    signedScope: {
      server: "srv-ms-a2",
      tier: 3,
      taskId: "task-1797679894-ygpdz7",
    },
    conversationId: conversationIdKind.parse("conv-1797592350-knoy7t"),
    taskId: taskIdKind.parse("task-1797679894-ygpdz7"),
    reason: "Install pending updates, switch SSH to key-only",
    minutes: 90,
    state: "requested",
    closeReason: null,
    requestedAt: new Date(NOW - 2 * MINUTE),
    decidedAt: null,
    expiresAt: null,
    closedAt: null,
    approval: null,
    denyNote: null,
    writes: 0,
    lastWriteAt: null,
    statement: null,
    approverCredentialId: null,
    ...over,
  };
}

const BOX = grant(1, {});
const GMAIL = grant(2, {
  permission: "account.write",
  title: "Live writes to google",
  subject: "write live to the user's google account from att-1797679894-xoblcn",
  scope: { checkout: "att-1797679894-xoblcn", providerId: "google" },
  signedScope: { checkout: "att-1797679894-xoblcn", providerId: "google" },
  reason: "Archive 3 Inbox threads to check Done all reaches Gmail",
  minutes: 15,
});
const SITE = grant(3, {
  title: "Tier 2 on website",
  subject: "run commands on website's box as tier 2 (the site's run user)",
  scope: { server: "srv-ms-a2", serverName: "ms-a2", site: "website", tier: 2 },
  signedScope: {
    server: "srv-ms-a2",
    site: "website",
    tier: 2,
    taskId: "task-1797679894-ygpdz7",
  },
  reason: "Restart the website unit after the config change",
  minutes: 20,
});
const MAIN_OPEN = grant(4, {
  permission: "main.write",
  title: "Main write",
  subject: "change main",
  scope: {},
  signedScope: { conversationId: "conv-1797592350-knoy7t" },
  reason: "Re-run the failed backup job to confirm the fix",
  minutes: 10,
  state: "open",
  decidedAt: new Date(NOW - 4 * MINUTE),
  expiresAt: new Date(NOW + 6 * MINUTE),
  approval: "passkey",
  writes: 2,
});
const BOX_OPEN = grant(5, {
  state: "open",
  decidedAt: new Date(NOW - 10 * MINUTE),
  expiresAt: new Date(NOW + 80 * MINUTE),
  approval: "passkey",
});
/** Asked before the one-line cap: the line cuts it, the detail says it whole. */
const LEGACY = grant(6, {
  state: "open",
  decidedAt: new Date(NOW - 10 * MINUTE),
  expiresAt: new Date(NOW + 80 * MINUTE),
  approval: "passkey",
  reason:
    "Finish the MS-A2 setup as root: install the 138 pending system updates, switch SSH to key-only logins, check the firewall rules, show the Windows entry in the boot menu, and save a backup of the disk-encryption header to your Mac. No TPM or encryption-key changes in this window.",
});

const noop = async () => {};

/** One grant's line, drawn through the report's own line with the row's real parts. */
function Row({
  grant: g,
  defaultOpen = false,
}: {
  grant: PrivilegedGrantRow;
  defaultOpen?: boolean;
}) {
  const fmt = useDateFormatter();
  const status = windowStatus(g, (d) => fmt.time(d));
  return (
    <HealthLineView
      status={status}
      title={"title" in status && status.title ? status.title : windowTitle(g)}
      defaultOpen={defaultOpen}
      actions={
        g.state === "requested" ? (
          <RequestButtons
            approveLabel="Approve with Touch ID"
            onApprove={noop}
            onDeny={noop}
          />
        ) : (
          <TimeLeftBadge until={g.expiresAt} />
        )
      }
      detail={() => (
        <WindowDetailView
          grant={g}
          onClose={g.state === "open" ? noop : undefined}
        />
      )}
    />
  );
}

function Scenario({ name, children }: { name: string; children: ReactNode }) {
  return (
    <Stack gap="2xs">
      <Text variant="caption" tone="muted">
        {name}
      </Text>
      <Stack gap="2xs">{children}</Stack>
    </Stack>
  );
}

/**
 * The privileged windows as the health report draws them, over fixture
 * grants: several requests in their card over an open window, one request
 * alone (unfolded), an open window unfolded, and a grant asked before the
 * one-line cap.
 */
export default function HealthRowsExhibit() {
  return (
    <Stack gap="lg">
      <Scenario name="Three requests waiting, one window open">
        <HealthRequestsView
          title={requestsTitle(3)}
          actions={<Button variant="ghost">Deny all</Button>}
        >
          <Row grant={BOX} />
          <Row grant={GMAIL} />
          <Row grant={SITE} />
        </HealthRequestsView>
        <Row grant={MAIN_OPEN} />
      </Scenario>
      <Scenario name="One request, unfolded">
        <HealthRequestsView>
          <Row grant={BOX} defaultOpen />
        </HealthRequestsView>
      </Scenario>
      <Scenario name="Open window, unfolded">
        <Row grant={BOX_OPEN} defaultOpen />
      </Scenario>
      <Scenario name="Open window asked before the one-line cap, unfolded">
        <Row grant={LEGACY} defaultOpen />
      </Scenario>
    </Stack>
  );
}
