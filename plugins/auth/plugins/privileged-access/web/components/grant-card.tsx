import { transient } from "@plugins/primitives/plugins/kept-state/core";
import { useState, type ReactElement } from "react";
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
import { useGrantAnswer } from "../internal/grant-answer";
import {
  cardSubject,
  listsWrites,
  openNote,
} from "../internal/permission-words";

const STATE_BADGE = {
  requested: { label: "Waiting for you", variant: "attention" },
  open: { label: "Open", variant: "success" },
  denied: { label: "Denied", variant: "muted" },
  closed: { label: "Closed", variant: "muted" },
} as const;

const CLOSE_REASON = {
  released: "handed back by the agent",
  "session-ended": "its session ended",
  expired: "its time ran out",
  user: "closed by you",
  "not-delivered": "the agent could not be reached",
} as const;

/**
 * One request for privileged access — to change main, or for live writes to
 * one of the user's real accounts from an agent's worktree — live: who asks,
 * what for, why and for how long, with
 * Approve (Touch ID) / Deny while it waits, Close now and every write made
 * under it while it is open. Drawn in the transcript where the agent asked
 * and in Settings → Privileged access.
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
  return <GrantBody grant={read.row} />;
}

function GrantBody({ grant }: { grant: PrivilegedGrantRow }): ReactElement {
  const badge = STATE_BADGE[grant.state];
  return (
    <Stack gap="sm" data-testid="main-write-grant" data-state={grant.state}>
      <Stack direction="row" gap="sm" align="center">
        <Badge variant={badge.variant}>{badge.label}</Badge>
        <Text as="span" variant="caption" tone="muted">
          <span className="font-mono">{grant.conversationId}</span> wants to{" "}
          {cardSubject(grant)} for up to {grant.minutes} min
        </Text>
      </Stack>
      <Text as="p">{grant.reason}</Text>
      {grant.state === "requested" && <Answer grant={grant} />}
      {grant.state === "open" && <OpenWindow grant={grant} />}
      {grant.state === "denied" && (
        <Text as="p" variant="caption" tone="muted">
          Denied <RelativeTime date={grant.decidedAt ?? grant.requestedAt} />
          {grant.denyNote ? `: ${grant.denyNote}` : "."}
        </Text>
      )}
      {grant.state === "closed" && (
        <Text as="p" variant="caption" tone="muted">
          Closed{" "}
          {grant.closeReason === null ? "" : CLOSE_REASON[grant.closeReason]}
          {grant.closedAt === null ? "" : " "}
          {grant.closedAt !== null && <RelativeTime date={grant.closedAt} />}
          {listsWrites(grant) &&
            ` · ${grant.writes} write${grant.writes === 1 ? "" : "s"} made`}
        </Text>
      )}
    </Stack>
  );
}

function Answer({ grant }: { grant: PrivilegedGrantRow }): ReactElement {
  const answer = useGrantAnswer(grant);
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
        <Stack gap="sm">
          <Stack direction="row" gap="sm" align="center">
            <Button onClick={answer.approve} data-testid="main-write-approve">
              {answer.firstPasskey
                ? "Approve (sets up Touch ID)"
                : "Approve with Touch ID"}
            </Button>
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
        </Stack>
      );
  }
}

/** How long an open window has left, in whole minutes (it runs on the wall clock the user was shown). */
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

function OpenWindow({ grant }: { grant: PrivilegedGrantRow }): ReactElement {
  const close = useEndpointMutation(closeGrant);
  const writes = useLive(privilegedAudit, {
    where: { grantId: grant.id, event: "write.allowed" },
    limit: 20,
  });
  return (
    <Stack gap="sm">
      <Stack direction="row" gap="sm" align="center">
        <Text as="span" variant="caption">
          {grant.expiresAt === null ? (
            // An open grant always has one (a CHECK holds it).
            "Open"
          ) : (
            <TimeLeft until={grant.expiresAt} />
          )}
          {openNote(grant)}
          {grant.approval === "click" ? " · approved by a click" : ""}
        </Text>
        {close.kind === "available" && (
          <Button
            variant="secondary"
            onClick={() => close.mutateAsync({ params: { grantId: grant.id } })}
            data-testid="main-write-close"
          >
            Close now
          </Button>
        )}
      </Stack>
      {listsWrites(grant) &&
        foldResource(writes, {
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
                  <Text
                    as="li"
                    key={w.id}
                    variant="caption"
                    className="font-mono"
                  >
                    <RelativeTime date={w.at} /> {w.detail}
                  </Text>
                ))}
              </Stack>
            ),
        })}
    </Stack>
  );
}
