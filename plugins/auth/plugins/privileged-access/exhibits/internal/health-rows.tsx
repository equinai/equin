import type { ReactNode } from "react";
import { Button } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { useDateFormatter } from "@plugins/fields/plugins/date/plugins/format/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import {
  HealthLineView,
  HealthRequestsView,
} from "@plugins/shell/plugins/health-report/web";
import type { PrivilegedGrantRow } from "../../core";
import {
  RequestButtons,
  requestsTitle,
  RunningBadge,
  TimeLeftBadge,
  WindowDetailView,
  windowStatus,
} from "../../web/components/open-windows-row";
import {
  APPROVED,
  APPROVED_OPEN,
  BOX,
  BOX_OPEN,
  GMAIL,
  LEGACY,
  MAIN_OPEN,
  permissionOf,
  RUN_ASKED,
  RUN_OPEN,
  STOP_ASKED,
} from "./fixtures";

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
      title={"title" in status && status.title ? status.title : g.title}
      defaultOpen={defaultOpen}
      actions={
        g.state === "requested" ? (
          <RequestButtons
            ceremony={g.level === "signed" ? "touch-id" : "click"}
            onApprove={noop}
            review={g.verbatim !== null}
            offersAlways={g.permission === APPROVED.permission}
            onDeny={noop}
          />
        ) : g.uses === "once" ? (
          <RunningBadge />
        ) : (
          <TimeLeftBadge until={g.expiresAt} />
        )
      }
      detail={() => (
        <WindowDetailView
          grant={g}
          permission={permissionOf(g)}
          onClose={g.state === "open" ? noop : undefined}
          onAlways={
            g.state === "requested" && g.permission === APPROVED.permission
              ? noop
              : undefined
          }
          approve={{
            ceremony: g.level === "signed" ? "touch-id" : "click",
            run: noop,
          }}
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
 * The agent permissions as the health report draws them, over fixture
 * grants: several requests of both levels in their card over an open window,
 * one request alone (unfolded) at each level, one a click opened, an open window unfolded, and a grant asked before the
 * one-line cap; then the two permissions that do one act (a command, processes
 * to stop), whose exact text is read before Approve.
 */
export default function HealthRowsExhibit() {
  return (
    <Stack gap="lg">
      <Scenario name="Three requests waiting (two take Touch ID, one a click), one open">
        <HealthRequestsView
          title={requestsTitle(3)}
          actions={<Button variant="ghost">Deny all</Button>}
        >
          <Row grant={BOX} />
          <Row grant={GMAIL} />
          <Row grant={APPROVED} />
        </HealthRequestsView>
        <Row grant={MAIN_OPEN} />
      </Scenario>
      <Scenario name="One request, unfolded">
        <HealthRequestsView>
          <Row grant={BOX} defaultOpen />
        </HealthRequestsView>
      </Scenario>
      <Scenario name="One request a click approves, unfolded">
        <HealthRequestsView>
          <Row grant={APPROVED} defaultOpen />
        </HealthRequestsView>
      </Scenario>
      <Scenario name="Two whose exact text is read before approving">
        <HealthRequestsView title={requestsTitle(2)}>
          <Row grant={RUN_ASKED} />
          <Row grant={STOP_ASKED} />
        </HealthRequestsView>
      </Scenario>
      <Scenario name="A command to run, unfolded">
        <HealthRequestsView>
          <Row grant={RUN_ASKED} defaultOpen />
        </HealthRequestsView>
      </Scenario>
      <Scenario name="Processes to stop, unfolded">
        <HealthRequestsView>
          <Row grant={STOP_ASKED} defaultOpen />
        </HealthRequestsView>
      </Scenario>
      <Scenario name="The command, running">
        <Row grant={RUN_OPEN} defaultOpen />
      </Scenario>
      <Scenario name="Approved by a click, open, unfolded">
        <Row grant={APPROVED_OPEN} defaultOpen />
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
