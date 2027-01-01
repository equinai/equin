import { transient } from "@plugins/primitives/plugins/kept-state/core";
import { useState, type ReactElement, type ReactNode } from "react";
import { useEndpointMutation } from "@plugins/infra/plugins/endpoints/web";
import { useLive } from "@plugins/network/plugins/live/web";
import { foldResource } from "@plugins/network/plugins/live/plugins/live-state/web";
import {
  Button,
  Input,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { Badge } from "@plugins/primitives/plugins/css/plugins/badge/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Placeholder } from "@plugins/primitives/plugins/css/plugins/placeholder/web";
import { Loading } from "@plugins/primitives/plugins/loading/web";
import { useDateFormatter } from "@plugins/fields/plugins/date/plugins/format/web";
import {
  RelativeTime,
  useNow,
} from "@plugins/primitives/plugins/relative-time/web";
import {
  closeGrant,
  privilegedAudit,
  privilegedGrants,
  type PrivilegedGrantRow,
} from "../../core";
import {
  approveLabel,
  useGrantAnswer,
  type GrantAnswer,
} from "../internal/grant-answer";
import {
  closeNote,
  recordedLine,
  recordsWrites,
  usePermission,
  type PermissionRead,
} from "../internal/registry";
import { Verbatim } from "./verbatim";

const STATE_BADGE = {
  requested: { label: "Waiting for you", variant: "attention" },
  open: { label: "Open", variant: "success" },
  denied: { label: "Denied", variant: "muted" },
  closed: { label: "Closed", variant: "muted" },
} as const;

/** A `once` grant's own words: its act runs, then is done. */
const ONCE_BADGE = {
  open: { label: "Running", variant: "success" },
  closed: { label: "Done", variant: "muted" },
} as const;

const ALWAYS_BADGE = { label: "Always allowed", variant: "success" } as const;

const CLOSE_REASON = {
  released: "handed back by the agent",
  "session-ended": "its session ended",
  expired: "its time ran out",
  user: "closed by you",
  "not-delivered": "the agent could not be reached",
  always: "always allowed",
  used: "done once",
} as const;

/**
 * One request for a permission, live: who asks, what for, why and for how
 * long, with Approve (a click, or Touch ID for a signed one) / Deny while it
 * waits, then where what happens under it is recorded, each write main counts,
 * and Close now while it is open. The same card for every permission: its
 * words are the grant's own, the rest is the registry's. Drawn in the
 * transcript where the agent asked and in Settings → Permissions.
 */
export function GrantCard({ grantId }: { grantId: string }): ReactElement {
  const read = useLive(privilegedGrants, { id: grantId });
  if (read.status === "loading")
    return <Loading variant="block" className="h-24 w-full" />;
  if (read.status === "error")
    return <Placeholder tone="error">{read.error.message}</Placeholder>;
  if (!read.found)
    return (
      <Placeholder>
        Request {grantId} is not on this instance (requests live on main).
      </Placeholder>
    );
  return <LiveGrant grant={read.row} />;
}

function LiveGrant({ grant }: { grant: PrivilegedGrantRow }): ReactElement {
  const permission = usePermission(grant.permission);
  const answer = useGrantAnswer(grant);
  const close = useEndpointMutation(closeGrant);
  return (
    <GrantCardView
      grant={grant}
      permission={permission}
      answer={answer}
      onClose={
        close.kind === "available"
          ? () => close.mutateAsync({ params: { grantId: grant.id } })
          : undefined
      }
      writes={<WriteList grantId={grant.id} />}
    />
  );
}

/** The card given its data: what the live card and its exhibit both draw. */
export function GrantCardView({
  grant,
  permission,
  answer,
  onClose,
  writes,
}: {
  grant: PrivilegedGrantRow;
  permission: PermissionRead;
  /** How the user answers it, while it waits. */
  answer: GrantAnswer;
  /** Close an open one now; absent on a host that cannot. */
  onClose?: () => Promise<unknown>;
  /** Each write made under it, drawn while it is open and main counts them. */
  writes: ReactNode;
}): ReactElement {
  const always = grant.closeReason === "always";
  const once = grant.uses === "once";
  const badge = always
    ? ALWAYS_BADGE
    : once && grant.state === "open"
      ? ONCE_BADGE.open
      : grant.closeReason === "used"
        ? ONCE_BADGE.closed
        : STATE_BADGE[grant.state];
  const counted = recordsWrites(permission);
  return (
    <Stack gap="sm" data-testid="main-write-grant" data-state={grant.state}>
      <Stack direction="row" gap="sm" align="center">
        <Badge variant={badge.variant}>{badge.label}</Badge>
        <Text as="span" variant="caption" tone="muted">
          <span className="font-mono">{grant.conversationId}</span> wants to{" "}
          {grant.subject}{" "}
          {once
            ? `(once, ${grant.minutes} min at most)`
            : `for up to ${grant.minutes} min`}
        </Text>
      </Stack>
      <Text as="p">{grant.reason}</Text>
      {grant.verbatim !== null && (
        <Verbatim text={grant.verbatim} testId="grant-verbatim" />
      )}
      {grant.state === "requested" && <Answer answer={answer} />}
      {grant.state === "open" && (
        <OpenGrant grant={grant} permission={permission} onClose={onClose} />
      )}
      {grant.state === "open" && counted && writes}
      {grant.state === "denied" && (
        <Text as="p" variant="caption" tone="muted">
          Denied <RelativeTime date={grant.decidedAt ?? grant.requestedAt} />
          {grant.denyNote ? `: ${grant.denyNote}` : "."}
        </Text>
      )}
      {always && (
        <Text as="p" variant="caption" tone="muted">
          Every agent may, from its next start on. Take it back in Settings,
          Permissions.
        </Text>
      )}
      {grant.result !== null && (
        <Verbatim text={grant.result} testId="grant-result" />
      )}
      {grant.state === "closed" && !always && (
        <Text as="p" variant="caption" tone="muted">
          Closed{" "}
          {grant.closeReason === null ? "" : CLOSE_REASON[grant.closeReason]}
          {grant.closedAt === null ? "" : " "}
          {grant.closedAt !== null && <RelativeTime date={grant.closedAt} />}
          {counted &&
            ` · ${grant.writes} write${grant.writes === 1 ? "" : "s"} made`}
        </Text>
      )}
    </Stack>
  );
}

function Answer({ answer }: { answer: GrantAnswer }): ReactElement {
  const [note, setNote] = useState("");
  switch (answer.kind) {
    case "unavailable":
      return (
        <Text as="p" variant="caption" tone="muted">
          {answer.message}
        </Text>
      );
    case "loading":
      return <Loading variant="block" className="h-8 w-40" />;
    case "error":
      return <Placeholder tone="error">{answer.message}</Placeholder>;
    case "ready":
      return (
        <Stack direction="row" gap="sm" align="center">
          <Button onClick={answer.approve} data-testid="main-write-approve">
            {approveLabel(answer.ceremony, answer.always !== null)}
          </Button>
          {answer.always !== null && (
            <Button
              variant="secondary"
              onClick={answer.always}
              data-testid="permission-always"
            >
              Always allow
            </Button>
          )}
          <Button
            variant="secondary"
            onClick={() => answer.deny(note)}
            data-testid="main-write-deny"
          >
            Deny
          </Button>
          <Input
            keep={transient("a note to the agent: sent with Deny at once")}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Note for the agent (optional)"
            aria-label="Note for the agent"
          />
        </Stack>
      );
  }
}

/** How long an open grant has left, in whole minutes (it runs on the wall clock the user was shown). */
function TimeLeft({ until }: { until: Date }): ReactElement {
  const now = useNow(30_000);
  const fmt = useDateFormatter();
  const minutes = Math.ceil((until.getTime() - now) / 60_000);
  return (
    <>
      {minutes > 0
        ? `Open, ${minutes} min left (until ${fmt.time(until)})`
        : "Time is up: closing"}
    </>
  );
}

/** How a click-approved grant says so: a signed one was, only for want of a passkey. Null when a passkey approved it, or nobody yet. */
export function clickNote(
  grant: Pick<PrivilegedGrantRow, "approval" | "level">,
): string | null {
  if (grant.approval !== "click") return null;
  return grant.level === "signed"
    ? "by a click (no passkey yet)"
    : "by a click";
}

function OpenGrant({
  grant,
  permission,
  onClose,
}: {
  grant: PrivilegedGrantRow;
  permission: PermissionRead;
  onClose?: () => Promise<unknown>;
}): ReactElement {
  const clicked = clickNote(grant);
  const recorded = recordedLine(grant, permission);
  const note = closeNote(permission);
  return (
    <Stack gap="xs">
      <Stack direction="row" gap="sm" align="center">
        <Text as="span" variant="caption">
          {grant.expiresAt === null ? (
            // An open grant always has one (a CHECK holds it).
            "Open"
          ) : grant.uses === "once" ? (
            "Running: its agent is told what came of it"
          ) : (
            <TimeLeft until={grant.expiresAt} />
          )}
          {clicked === null ? "" : ` · approved ${clicked}`}
        </Text>
        {onClose !== undefined && (
          <Button
            variant="secondary"
            onClick={onClose}
            data-testid="main-write-close"
          >
            {grant.uses === "once" ? "Stop it" : "Close now"}
          </Button>
        )}
      </Stack>
      {recorded === null ? (
        <Loading variant="block" className="h-4 w-40" />
      ) : (
        <Text as="p" variant="caption" tone="muted">
          Recorded: {recorded}
        </Text>
      )}
      {note !== null && (
        <Text as="p" variant="caption" tone="muted">
          Close now: {note}
        </Text>
      )}
    </Stack>
  );
}

/** The newest writes made under a grant, as the audit holds them. */
function WriteList({
  grantId,
}: {
  grantId: PrivilegedGrantRow["id"];
}): ReactElement {
  const writes = useLive(privilegedAudit, {
    where: { grantId, event: "write.allowed" },
    limit: 20,
  });
  return foldResource(writes, {
    loading: () => <Loading variant="block" className="h-6 w-full" />,
    error: (err) => <Placeholder tone="error">{err.message}</Placeholder>,
    ready: (rows) =>
      rows.length === 0 ? (
        <Text as="p" variant="caption" tone="muted">
          No write yet.
        </Text>
      ) : (
        <Stack gap="2xs" as="ul">
          {rows.map((w) => (
            <Text as="li" key={w.id} variant="caption" className="font-mono">
              <RelativeTime date={w.at} /> {w.detail}
            </Text>
          ))}
        </Stack>
      ),
  });
}
