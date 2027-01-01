import type { ReactElement, ReactNode } from "react";
import { useEndpointMutation } from "@plugins/infra/plugins/endpoints/web";
import { useLive } from "@plugins/network/plugins/live/web";
import { useDateFormatter } from "@plugins/fields/plugins/date/plugins/format/web";
import {
  ownFailure,
  type HealthStatus,
  type SetItemProps,
  type SetRows,
} from "@plugins/shell/plugins/health-report/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import { useCollapsibleContext } from "@plugins/primitives/plugins/collapsible/web";
import { Button, cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { rigidClass } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import { Badge } from "@plugins/primitives/plugins/css/plugins/badge/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { Line } from "@plugins/primitives/plugins/css/plugins/line/web";
import { Meter } from "@plugins/primitives/plugins/css/plugins/meter/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Placeholder } from "@plugins/primitives/plugins/css/plugins/placeholder/web";
import { Loading } from "@plugins/primitives/plugins/loading/web";
import { useNow } from "@plugins/primitives/plugins/relative-time/web";
import { renderInlineChip } from "@plugins/primitives/plugins/text-editor/plugins/inline-chip/web";
import {
  closeGrant,
  denyGrant,
  GRANT_REASON_MAX,
  privilegedGrants,
  type PrivilegedGrantRow,
} from "../../core";
import {
  approveLabel,
  useGrantAnswer,
  type Ceremony,
} from "../internal/grant-answer";
import {
  closeNote,
  recordedLine,
  usePermission,
  type PermissionRead,
} from "../internal/registry";
import { clickNote } from "./grant-card";
import { Verbatim } from "./verbatim";

const shieldIcon = symbol("shield");
const fingerprintIcon = symbol("fingerprint");
const clickIcon = symbol("touch-app");

/**
 * The reason as the row's one line. A request is refused past
 * `GRANT_REASON_MAX`, so only a grant asked before that cap is cut here (its
 * whole reason is then the first thing its detail says).
 */
function reasonLine(reason: string): string {
  return reason.length > GRANT_REASON_MAX
    ? `${reason.slice(0, GRANT_REASON_MAX - 1).trimEnd()}…`
    : reason;
}

/** What the row says about one grant it lists (asking, or open). */
export function windowStatus(
  grant: PrivilegedGrantRow,
  time: (d: Date) => string,
): HealthStatus {
  if (grant.state === "requested")
    // The agent is blocked on the user: amber until approved or
    // denied (not acknowledgeable — the request is the thing to answer).
    return {
      state: "attention",
      // Also the report's verdict while this is the one thing waiting.
      title: `${grant.title} · waiting for you`,
      // One a click approves says its whole scope on the line that wraps: the
      // title is cut to the row's width, and that click is the whole check.
      summary:
        grant.uses === "once"
          ? `Once · ${reasonLine(grant.reason)}`
          : grant.level === "approved"
          ? `Lets it ${grant.subject}, for ${grant.minutes} min · ${reasonLine(grant.reason)}`
          : `${grant.minutes} min · ${reasonLine(grant.reason)}`,
      // How it is approved: Touch ID, or a click.
      icon: grant.level === "signed" ? fingerprintIcon : clickIcon,
      causedBy: ownFailure,
    };
  const until =
    grant.uses === "once"
      ? "Running"
      : grant.expiresAt === null
      ? "Open"
      : `Open until ${time(new Date(grant.expiresAt))}`;
  return {
    state: "info",
    summary: reasonLine(grant.reason),
    icon: shieldIcon,
    // Marked on the dot: an agent holds a permission right now.
    marks: [
      {
        id: `privileged-window:${grant.id}`,
        icon: shieldIcon,
        label: `${grant.title} · ${until}`,
      },
    ],
  };
}

/**
 * The health report's agent permissions: one row per grant an agent is
 * waiting on (`attention` — a request, so the report draws it first, in its
 * requests card, with Deny / Approve on the row) or holds open (`info`, with a
 * shield mark on the dot and its time left on the row). Expanded, each says
 * who asked, what it grants and where it is recorded (an open one: its time
 * bar and Close now). Grants live on main, so a worktree's set is empty and
 * draws nothing.
 */
export function useOpenWindowRows(): SetRows {
  const read = useLive(privilegedGrants, {
    where: { state: { in: ["requested", "open"] } },
  });
  const fmt = useDateFormatter();
  switch (read.status) {
    case "loading":
      return { kind: "pending" };
    case "error":
      return { kind: "error", summary: read.error.message };
    case "ready":
      return {
        kind: "ready",
        rows: read.data.map((grant) => ({
          key: grant.id,
          title: grant.title,
          status: windowStatus(grant, (d) => fmt.time(d)),
        })),
      };
  }
}

/** The requests card's heading once several wait, whatever each one takes. */
export function requestsTitle(count: number): string {
  return `${count} requests waiting for you`;
}

/** Whole minutes an open window has left on the wall clock (0 once its time is up). */
function useMinutesLeft(until: Date | null): number | null {
  const now = useNow(30_000);
  if (until === null) return null;
  return Math.max(0, Math.ceil((new Date(until).getTime() - now) / 60_000));
}

/** A request's answer on its own line: Deny, and Approve — a plain one for a click, marked with a fingerprint when it takes Touch ID. */
export function RequestButtons({
  ceremony,
  onApprove,
  offersAlways,
  onDeny,
  review,
}: {
  ceremony: Ceremony["kind"];
  /** What it approves is a text the line has no room for: Review unfolds it, and Approve is under it. */
  review: boolean;
  onApprove: () => Promise<void>;
  /** Whether its detail offers "Always allow": this one is then the "Allow" beside it. */
  offersAlways: boolean;
  onDeny: () => Promise<void>;
}): ReactElement {
  return (
    <>
      <Button variant="ghost" onClick={onDeny} data-testid="main-write-deny">
        Deny
      </Button>
      {review ? (
        <ReviewButton />
      ) : (
      <Button
        onClick={onApprove}
        tooltip={
          ceremony === "click" ? undefined : approveLabel(ceremony, false)
        }
        data-testid="main-write-approve"
      >
        {ceremony !== "click" && <Icon icon={fingerprintIcon} />}
        {offersAlways ? "Allow" : "Approve"}
      </Button>
      )}
    </>
  );
}

/** A `once` grant whose act has not ended. */
export function RunningBadge(): ReactNode {
  return <Badge variant="success">Running</Badge>;
}

/** Unfolds the line it is on; gone once it is, since Approve is then in view. */
function ReviewButton(): ReactNode {
  const fold = useCollapsibleContext();
  if (fold === null)
    throw new Error("ReviewButton is drawn on a line that does not unfold");
  if (fold.open) return null;
  return (
    <Button onClick={fold.toggle} data-testid="permission-review">
      Review
    </Button>
  );
}

function RequestAnswer({ grant }: { grant: PrivilegedGrantRow }): ReactNode {
  const answer = useGrantAnswer(grant);
  switch (answer.kind) {
    case "unavailable":
      // The detail says why; the line draws no control that cannot work.
      return null;
    case "loading":
      return <Loading variant="block" className="h-6 w-24" />;
    case "error":
      return <Badge variant="failed">{answer.message}</Badge>;
    case "ready":
      return (
        <RequestButtons
          ceremony={answer.ceremony}
          review={grant.verbatim !== null}
          onApprove={answer.approve}
          offersAlways={answer.always !== null}
          onDeny={() => answer.deny()}
        />
      );
  }
}

/** How long an open window has left, as the row's trailing pill. */
export function TimeLeftBadge({ until }: { until: Date | null }): ReactNode {
  const minutes = useMinutesLeft(until);
  if (minutes === null) return <Badge variant="success">Open</Badge>;
  return (
    <Badge variant="success">
      {minutes > 0 ? `${minutes} min left` : "Closing"}
    </Badge>
  );
}

/** One grant of the set, read live by its row's key. */
function useWindowGrant(rowKey: string) {
  return useLive(privilegedGrants, { id: rowKey });
}

/** The row's trailing controls: a request's Deny / Approve, an open window's time left. */
export function OpenWindowActions({ rowKey }: SetItemProps): ReactNode {
  const read = useWindowGrant(rowKey);
  // Loading: the line already shows; a failed read is said by the detail.
  if (read.status === "loading" || read.status === "error") return null;
  if (!read.found) return null;
  const grant = read.row;
  if (grant.state === "requested") return <RequestAnswer grant={grant} />;
  if (grant.state === "open")
    return grant.uses === "once" ? (
      <RunningBadge />
    ) : (
      <TimeLeftBadge until={grant.expiresAt} />
    );
  return null;
}

/** One labelled line of the detail. */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Line className="gap-md">
      <Text variant="caption" tone="muted" className={cn("w-16", rigidClass())}>
        {label}
      </Text>
      <Fill>
        <Text variant="caption">{children}</Text>
      </Fill>
    </Line>
  );
}

/** An open window's time as a bar draining from when it opened to when it closes. */
function TimeBar({ from, until }: { from: Date; until: Date }) {
  const now = useNow(30_000);
  const fmt = useDateFormatter();
  const start = new Date(from).getTime();
  const end = new Date(until).getTime();
  const left = end > start ? (end - now) / (end - start) : 0;
  const minutes = Math.max(0, Math.ceil((end - now) / 60_000));
  return (
    <Line className="gap-sm">
      <Text variant="caption" tone="muted">
        {fmt.time(new Date(from))}
      </Text>
      <Fill>
        <Meter
          value={left}
          tone="success"
          size="thin"
          label="Time left"
          valueText={`${minutes} min left`}
        />
      </Fill>
      <Text variant="caption" tone="muted">
        {fmt.time(new Date(until))}
      </Text>
    </Line>
  );
}

/**
 * A grant's detail as the row unfolds it, given its data: the whole reason
 * when the line had to cut it, an open window's time bar, who asked, what it
 * grants, for how long and where it is recorded — then Close now (`onClose`,
 * an open window on a host that can close it), or Always allow (`onAlways`, a
 * request that offers it: here, under what it lets every agent do, not on the
 * line).
 */
export function WindowDetailView({
  grant,
  permission,
  unavailable,
  onClose,
  onAlways,
  approve,
}: {
  grant: PrivilegedGrantRow;
  permission: PermissionRead;
  /** Why this host cannot answer the request, when it cannot. */
  unavailable?: string;
  onClose?: () => Promise<unknown>;
  onAlways?: () => Promise<void>;
  /** Approve under the exact text, for a request that has one; absent while it cannot be answered. */
  approve?: { ceremony: Ceremony["kind"]; run: () => Promise<void> };
}): ReactElement {
  const once = grant.uses === "once";
  const open = grant.state === "open";
  const clicked = clickNote(grant);
  const recorded = recordedLine(grant, permission);
  const note = closeNote(permission);
  return (
    <Stack gap="sm" data-testid="main-write-grant" data-state={grant.state}>
      {grant.reason.length > GRANT_REASON_MAX && (
        <Text as="p" variant="caption">
          {grant.reason}
        </Text>
      )}
      {grant.verbatim !== null && (
        <Verbatim text={grant.verbatim} testId="grant-verbatim" />
      )}
      {open &&
        !once &&
        grant.decidedAt !== null &&
        grant.expiresAt !== null && (
          <TimeBar from={grant.decidedAt} until={grant.expiresAt} />
        )}
      <Stack gap="2xs">
        <Fact label="Asked by">
          {renderInlineChip(grant.conversationId) ?? grant.conversationId}
        </Fact>
        <Fact label="Lets it">{grant.subject}</Fact>
        {!open && (
          <Fact label="For">
            {once
              ? `Once, ${grant.minutes} min at most`
              : `Up to ${grant.minutes} min, then it closes itself`}
          </Fact>
        )}
        <Fact label="Recorded">
          {recorded ?? <Loading variant="block" className="h-4 w-40" />}
        </Fact>
        {clicked !== null && <Fact label="Approved">{clicked}</Fact>}
        {open && note !== null && <Fact label="Close now">{note}</Fact>}
        {unavailable !== undefined && <Fact label="Answer">{unavailable}</Fact>}
      </Stack>
      {open && onClose !== undefined && (
        <Stack direction="row" gap="sm" justify="end">
          <Button
            variant="secondary"
            onClick={onClose}
            data-testid="main-write-close"
          >
            {once ? "Stop it" : "Close now"}
          </Button>
        </Stack>
      )}
      {!open && grant.verbatim !== null && approve !== undefined && (
        <Stack direction="row" gap="sm" justify="end">
          <Button onClick={approve.run} data-testid="main-write-approve">
            {approveLabel(approve.ceremony, false)}
          </Button>
        </Stack>
      )}
      {!open && onAlways !== undefined && (
        <Stack direction="row" gap="sm" justify="end">
          <Button
            variant="secondary"
            onClick={onAlways}
            data-testid="permission-always"
          >
            Always allow, for every agent
          </Button>
        </Stack>
      )}
    </Stack>
  );
}

function RequestedDetail({ grant }: { grant: PrivilegedGrantRow }) {
  const answer = useGrantAnswer(grant);
  const permission = usePermission(grant.permission);
  return (
    <WindowDetailView
      grant={grant}
      permission={permission}
      unavailable={answer.kind === "unavailable" ? answer.message : undefined}
      onAlways={
        answer.kind === "ready" ? (answer.always ?? undefined) : undefined
      }
      approve={
        answer.kind === "ready"
          ? { ceremony: answer.ceremony, run: answer.approve }
          : undefined
      }
    />
  );
}

function OpenDetail({ grant }: { grant: PrivilegedGrantRow }) {
  const close = useEndpointMutation(closeGrant);
  const permission = usePermission(grant.permission);
  return (
    <WindowDetailView
      grant={grant}
      permission={permission}
      onClose={
        close.kind === "available"
          ? () => close.mutateAsync({ params: { grantId: grant.id } })
          : undefined
      }
    />
  );
}

/** Expanded: who asked, what it grants, where it is recorded — and Close now on an open one. */
export function OpenWindowDetail({ rowKey }: SetItemProps): ReactElement {
  const read = useWindowGrant(rowKey);
  if (read.status === "loading")
    return <Loading variant="block" className="h-16 w-full" />;
  if (read.status === "error")
    return <Placeholder tone="error">{read.error.message}</Placeholder>;
  if (!read.found)
    return (
      <Placeholder>
        Request {rowKey} is not on this instance (requests live on main).
      </Placeholder>
    );
  return read.row.state === "open" ? (
    <OpenDetail grant={read.row} />
  ) : (
    <RequestedDetail grant={read.row} />
  );
}

/** Over every waiting request at once: tell each agent no. Approving stays one answer per request. */
export function DenyAllRequests(): ReactNode {
  const read = useLive(privilegedGrants, {
    where: { state: { in: ["requested"] } },
  });
  const deny = useEndpointMutation(denyGrant);
  // Nothing to deny until the requests are read; a failed read offers no
  // control over a list it does not know.
  if (read.status === "loading" || read.status === "error") return null;
  if (deny.kind !== "available") return null;
  const waiting = read.data;
  return (
    <Button
      variant="ghost"
      onClick={async () => {
        await Promise.all(
          waiting.map((grant) =>
            deny.mutateAsync({ params: { grantId: grant.id }, body: {} }),
          ),
        );
      }}
    >
      Deny all
    </Button>
  );
}
