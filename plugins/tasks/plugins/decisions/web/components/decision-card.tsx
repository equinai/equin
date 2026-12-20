import { useState, type ReactElement } from "react";
import { rowOrStale, useLive } from "@plugins/network/plugins/live/web";
import { ResourceErrorInline } from "@plugins/network/plugins/live/plugins/live-state/web";
import { Markdown } from "@plugins/primitives/plugins/markdown/web";
import { Badge } from "@plugins/primitives/plugins/css/plugins/badge/web";
import { Card } from "@plugins/primitives/plugins/css/plugins/card/web";
import {
  selfClass,
  Stack,
} from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { foldResource } from "@plugins/network/plugins/live/plugins/live-state/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Button } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { Row } from "@plugins/primitives/plugins/css/plugins/row/web";
import { Loading } from "@plugins/primitives/plugins/loading/web";
import { RelativeTime } from "@plugins/primitives/plugins/relative-time/web";
import { TextEditor } from "@plugins/primitives/plugins/text-editor/web";
import {
  UserMessageCard,
  UserMessageText,
} from "@plugins/conversations/plugins/conversation-view/plugins/user-message/web";
import { rowAction } from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/plugins/row-actions/web";
import {
  RowActions,
  rowActionsAnchor,
} from "@plugins/primitives/plugins/row-actions/web";
import {
  keptField,
  type KeptPart,
} from "@plugins/primitives/plugins/kept-state/core";
import {
  decisionAgent,
  decisionExchanges,
  decisionsList,
  type DecisionExchangeRow,
  type DecisionOption,
  type DecisionRow,
} from "../../core";
import { NewMark } from "./decision-state";
import {
  decisionPresentation,
  statePresentation,
  type DecisionPresentation,
} from "../internal/presentation";
import {
  PastVersion,
  useDecisionVersions,
  VersionNav,
  versionEnd,
} from "./decision-versions";
import { threadAsOf } from "../internal/thread-as-of";
import { isAnswerable, type DecisionDraft } from "../internal/drafts";
import { useSendAnsweredSection } from "../internal/section-send";
import { DecisionCardSlots } from "../slots";

/**
 * One decision in full — what every surface (the inbox's detail, later the
 * conversation tray and the page block) draws: its label, state pill, new
 * mark, lineage and time; the question; the outcome (or "Split into …") once
 * closed; the markdown body; the options, one sentence each, the recommended
 * one marked; and its thread — the latest exchange shown, the earlier ones
 * folded. Given its `draft`, it is answered in place: the options pick (and
 * unpick), a note goes with the pick or asks a question, an FYI takes "Got
 * it" — all drafts until the SubmitBar sends them.
 *
 * Once edited, its header steps through its versions (`‹ n / N ›`): a past
 * one shows what the decision said then, read-only, with the thread as it
 * stood when that version was replaced, in full — so what the user wrote
 * against it stays readable after the agent rewrites the decision.
 *
 * `under`: what the row this card expands beneath already prints beside the
 * decision's label — `"question"` (an open row) or `"outcome"` (a closed
 * row). The card then leaves out the label and that line and draws no box of
 * its own — the row's frame is its box (the list's `frame: "fold"`), so the
 * row is its heading; `null` for a card that stands on its own (the inbox's
 * detail).
 *
 * `onAnswered(via)`: the user is done with this one — they picked an option
 * (`"pick"`; never an unpick), pressed Enter in the note (`"note"`;
 * Shift+Enter is a new line, ⌘↵ stays the Submit bar's) or turned on "Got
 * it" / "Close without answering" (`"close"`; never turning it off). The
 * surface moves on to the next decision, and the agent's whole section is
 * sent once every one of its open decisions holds an answer
 * (`useSendAnsweredSection`).
 * `autoFocusNote`: the note takes focus when the card
 * mounts (a surface that moved on to it from the previous decision's note).
 */
export function DecisionCard({
  decision,
  seenBefore,
  draft,
  under,
  onAnswered,
  autoFocusNote = false,
}: {
  decision: DecisionRow;
  under: "question" | "outcome" | null;
  onAnswered?: (via: AnsweredVia) => void;
  autoFocusNote?: boolean;
  /** The decision's drafted answer (`useDecisionDrafts().part(id)`); absent: read-only. */
  draft?: KeptPart<DecisionDraft>;
  /**
   * What the new marks compare against: when the user last saw it BEFORE this
   * showing. A surface that marks the decision seen on open passes the
   * `seenAt` it read when it opened, so what was new stays marked while shown.
   */
  seenBefore: Date | null;
}): ReactElement {
  const versions = useDecisionVersions(decision.id);
  // Done with this one: the surface moves on, and the agent's section goes
  // out once every one of its decisions is answered.
  const sendSection = useSendAnsweredSection(decision.taskId);
  const answered = (via: AnsweredVia) => {
    onAnswered?.(via);
    sendSection();
  };
  // The past version shown, null for what the decision says now. Kept per
  // showing: a card opened again starts on the current version.
  const [viewing, setViewing] = useState<string | null>(null);
  const presentation = decisionPresentation(decision);
  const isNew =
    seenBefore === null ||
    (decision.latestAgentAt !== null && decision.latestAgentAt > seenBefore);
  const header = (pill: DecisionPresentation, newMark: boolean) => (
    <Stack direction="row" gap="sm" align="center" wrap>
      {under === null ? (
        <Text variant="code" tone="muted">
          {decision.label}
        </Text>
      ) : null}
      <Badge variant={pill.variant} shape="pill">
        {pill.label}
      </Badge>
      {newMark ? <NewMark /> : null}
      {decision.fromDecisionId !== null ? (
        <FromLabel decisionId={decision.fromDecisionId} />
      ) : null}
      <Text variant="caption" tone="muted">
        <RelativeTime date={decision.openedAt} />
      </Text>
      <Fill />
      <VersionNav versions={versions} viewing={viewing} onView={setViewing} />
    </Stack>
  );
  const body =
    viewing !== null ? (
      // A past version, read-only: what the decision said then (its pill,
      // question, outcome, body and options) and the thread as it stood when
      // the next version replaced it, unfolded. Answering is on the current
      // version only.
      <PastVersion decisionId={decision.id} versionId={viewing}>
        {(past, at) => (
          <Stack gap="md">
            {header(statePresentation(past), false)}
            <Stack direction="row" gap="sm" align="center" wrap>
              <Text variant="caption" tone="muted">
                Earlier version, from <RelativeTime date={at} />
              </Text>
              <Button variant="ghost" onClick={() => setViewing(null)}>
                Back to the current version
              </Button>
            </Stack>
            <Text as="h2" variant="heading">
              {past.question}
            </Text>
            {past.outcome !== null ? (
              <Text variant="label">{past.outcome}</Text>
            ) : null}
            {past.body.trim() !== "" ? <Markdown>{past.body}</Markdown> : null}
            {past.options.length > 0 ? (
              <Options options={past.options} draft={null} />
            ) : null}
            {versions.status === "ready" ? (
              <Thread
                key={`${decision.id}:${viewing}`}
                decision={decision}
                seenBefore={seenBefore}
                asOf={versionEnd(versions.data, viewing)}
              />
            ) : null}
          </Stack>
        )}
      </PastVersion>
    ) : (
      <Stack gap="md">
        {header(presentation, isNew)}
        {under === "question" ? null : (
          <Text as="h2" variant="heading">
            {decision.question}
          </Text>
        )}
        <Outcome decision={decision} showOutcome={under !== "outcome"} />
        {decision.body.trim() !== "" ? (
          <Markdown>{decision.body}</Markdown>
        ) : null}
        {decision.options.length > 0 ? (
          <Options
            options={decision.options}
            draft={draft !== undefined && isAnswerable(decision) ? draft : null}
            onPicked={() => answered("pick")}
          />
        ) : null}
        <Thread key={decision.id} decision={decision} seenBefore={seenBefore} />
        {decision.tab === "answered" && decision.state !== "other" ? (
          <Text variant="caption" tone="muted">
            {decision.unconsumedAnswers > 0 || decision.pendingQuestions > 0
              ? `Answered — sent to ${decision.taskTitle}, waiting for it to act on your answer.`
              : `Answered — with ${decision.taskTitle} until it closes it or asks you again.`}
          </Text>
        ) : null}
        {draft !== undefined ? (
          <DecisionCardSlots.AboveAnswer.Render>
            {(item) => <item.component decision={decision} />}
          </DecisionCardSlots.AboveAnswer.Render>
        ) : null}
        {draft !== undefined && isAnswerable(decision) ? (
          <Answer
            decision={decision}
            draft={draft}
            onAnswered={answered}
            autoFocusNote={autoFocusNote}
          />
        ) : null}
      </Stack>
    );
  return under === null ? <Card>{body}</Card> : body;
}

/** How the user finished with a decision (`DecisionCard.onAnswered`). */
export type AnsweredVia = "pick" | "note" | "close";

/** The decision this one comes from, by its label once read. */
function FromLabel({ decisionId }: { decisionId: string }): ReactElement {
  const from = rowOrStale(useLive(decisionsList, { id: decisionId }));
  return (
    <Text variant="caption" tone="muted">
      {from === undefined ? "from another decision" : `from ${from.label}`}
    </Text>
  );
}

/** How many decisions split from one the card names. */
const SPLIT_SHOWN = 20;

/**
 * A closed decision's outcome (unless its row already prints it), and the
 * decisions split from it (derived from their `from`).
 */
function Outcome({
  decision,
  showOutcome,
}: {
  decision: DecisionRow;
  showOutcome: boolean;
}): ReactElement | null {
  const split = useLive(decisionsList, {
    where: { fromDecisionId: decision.id },
    limit: SPLIT_SHOWN,
  });
  // "Split into" is an addition to the outcome: nothing while it loads.
  const splitLine = foldResource(split, {
    loading: () => null,
    error: (error) => (
      <ResourceErrorInline
        variant="inline"
        subject="the decisions split from it"
        error={error}
        refetch={split.refetch}
      />
    ),
    ready: (rows) =>
      rows.length === 0 ? null : (
        <Text variant="caption" tone="muted">
          {`Split into ${rows.map((d) => d.label).join(", ")}${split.status === "ready" && split.canGrow ? ", and more" : ""}`}
        </Text>
      ),
  });
  const outcome = showOutcome ? decision.outcome : null;
  if (outcome === null && splitLine === null) return null;
  return (
    <Stack gap="2xs">
      {outcome !== null ? <Text variant="label">{outcome}</Text> : null}
      {splitLine}
    </Stack>
  );
}

/**
 * The options, one sentence each; the recommended one says so, quietly. With
 * a draft each is a pick (a second press unpicks it), the chosen one marked
 * "Your pick". `onPicked` runs after a pick (never an unpick).
 */
function Options({
  options,
  draft,
  onPicked,
}: {
  options: readonly DecisionOption[];
  draft: KeptPart<DecisionDraft> | null;
  onPicked?: () => void;
}): ReactElement {
  return (
    <Stack gap="xs">
      {/* eslint-disable-next-line data-view/no-adhoc-row-list -- a decision's options are a choice control (one pick), not a list of records */}
      {options.map((o, i) => {
        const picked = draft !== null && draft.value.pick === o.key;
        const mark = picked ? (
          <Text variant="caption">Your pick</Text>
        ) : o.recommended ? (
          <Text variant="caption" tone="muted">
            Recommended
          </Text>
        ) : null;
        if (draft === null)
          return (
            <Stack key={o.key} direction="row" gap="sm" align="start">
              <Badge mono>{o.key}</Badge>
              <Fill>
                <Text>{o.text}</Text>
              </Fill>
              {mark}
            </Stack>
          );
        return (
          <Row
            key={o.key}
            selected={picked}
            aria-pressed={picked}
            aria-label={
              i < 9 ? `Pick ${o.key} (key ${i + 1})` : `Pick ${o.key}`
            }
            icon={
              <Badge mono variant={picked ? "primary" : "muted"}>
                {o.key}
              </Badge>
            }
            onClick={() => {
              draft.set((d) => ({ ...d, pick: picked ? null : o.key }));
              if (!picked) onPicked?.();
            }}
          >
            <Stack direction="row" gap="sm" align="start">
              {/* An option is read whole, never ellipsized: a column Stack
                  resets the row's single-line context so the text wraps. */}
              <Fill>
                <Stack gap="none">
                  <Text>{o.text}</Text>
                </Stack>
              </Fill>
              {mark}
            </Stack>
          </Row>
        );
      })}
    </Stack>
  );
}

/**
 * The answer box: the note (with a pick, or a question without one), "Got
 * it" on an FYI, "Close" on a finished agent's decision, and what the last
 * Submit said when it did not take it. A finished agent is said up front: its
 * answer is kept here, never sent.
 */
function Answer({
  decision,
  draft,
  onAnswered,
  autoFocusNote,
}: {
  decision: DecisionRow;
  draft: KeptPart<DecisionDraft>;
  /**
   * Done with this decision (`DecisionCard.onAnswered`): Enter in the note,
   * or "Got it" / "Close without answering" turned on — that is its answer.
   */
  onAnswered: (via: AnsweredVia) => void;
  autoFocusNote: boolean;
}): ReactElement {
  const agent = useLive(decisionAgent, { taskId: decision.taskId });
  // Said once known; a failed read says so instead.
  const agentLine = foldResource(agent, {
    loading: (): ReactElement | null => null,
    error: (error) => (
      <Text variant="caption" tone="destructive">
        {`Could not read whether its agent has finished: ${error.message}`}
      </Text>
    ),
    unavailable: (message) => (
      <Text variant="caption" tone="muted">
        {message}
      </Text>
    ),
    ready: (a) =>
      a?.finished === true ? (
        <Text variant="caption" tone="muted">
          {`${decision.taskTitle} has finished — your answer will be kept here, not sent.`}
        </Text>
      ) : null,
  });
  const finished = foldResource(agent, {
    loading: () => false,
    error: () => false,
    unavailable: () => false,
    ready: (a) => a?.finished === true,
  });
  const d = draft.value;
  const canClose = decision.state === "fyi" || finished;
  return (
    <Stack gap="xs">
      {agentLine}
      {/* The prompt's own editor, one row that grows: a pasted or dropped
          image or file and chips (`<ui-context>`, ids) work as in any prompt.
          Not a composer — there is no control bar to configure the answer. */}
      <Stack direction="row" gap="xs" align="center">
        <Fill>
          <TextEditor
            keep={keptField(draft, "note")}
            minRows={1}
            maxHeight="16rem"
            // Enter moves on to the next decision; ⌘↵ is left to the
            // Submit bar (`bare-enter`), Shift+Enter is a new line.
            onSubmit={() => onAnswered("note")}
            submitMode="bare-enter"
            autoFocus={autoFocusNote}
            namespace={`decision-note-${decision.id}`}
            ariaLabel="Your note"
            placeholder={
              decision.state === "fyi"
                ? "Ask about this…"
                : "Add a note, or ask a question…"
            }
          />
        </Fill>
        <Stack direction="row" gap="xs" align="center">
          <DecisionCardSlots.AnswerAction.Render>
            {(item) => <item.component decision={decision} />}
          </DecisionCardSlots.AnswerAction.Render>
        </Stack>
      </Stack>
      {canClose || d.close ? (
        <Stack direction="row" gap="sm" align="center">
          <Button
            variant="ghost"
            pressed={d.close}
            pressedLook="marked"
            className={selfClass("start")}
            onClick={() => {
              const closing = !d.close;
              draft.set((p) => ({ ...p, close: !p.close }));
              if (closing) onAnswered("close");
            }}
          >
            {decision.state === "fyi" ? "Got it" : "Close without answering"}
          </Button>
          {d.close ? (
            <Text variant="caption" tone="muted">
              {d.note.trim() === ""
                ? "Closes it on Submit, without telling the agent."
                : "Closes it on Submit; your note is kept here, not sent to the agent."}
            </Text>
          ) : null}
        </Stack>
      ) : null}
      {d.refused !== null ? (
        <Text variant="caption" tone="destructive">
          {`Not taken: ${d.refused}`}
        </Text>
      ) : null}
    </Stack>
  );
}

/**
 * The thread, oldest first: the latest exchange shown, the earlier ones
 * behind one toggle. Given `asOf` (a past version's end), the thread as it
 * stood then, every exchange shown.
 */
function Thread({
  decision,
  seenBefore,
  asOf,
}: {
  decision: DecisionRow;
  seenBefore: Date | null;
  asOf?: Date;
}): ReactElement | null {
  const thread = useLive(decisionExchanges, {
    where: { decisionId: decision.id },
  });
  const [showAll, setShowAll] = useState(false);
  if (thread.status === "loading") return <Loading variant="rows" count={1} />;
  if (thread.status === "error")
    return (
      <ResourceErrorInline
        variant="inline"
        subject="the decision's thread"
        error={thread.error}
        refetch={thread.refetch}
      />
    );
  const exchanges =
    asOf === undefined ? thread.data : threadAsOf(thread.data, asOf);
  if (exchanges.length === 0) return null;
  const shown = showAll || asOf !== undefined ? exchanges : exchanges.slice(-1);
  const earlier = exchanges.length - shown.length;
  return (
    <Stack gap="sm">
      {earlier > 0 ? (
        <Button
          variant="ghost"
          className={selfClass("start")}
          onClick={() => setShowAll(true)}
        >
          {earlier === 1
            ? "1 earlier exchange"
            : `${earlier} earlier exchanges`}
        </Button>
      ) : null}
      {shown.map((e) => (
        <Exchange key={e.id} exchange={e} seenBefore={seenBefore} />
      ))}
    </Stack>
  );
}

/**
 * What the user said in an exchange — the head (their pick, or what kind of
 * note) and their note, drawn as the prompt field wrote it — or null for an
 * agent note.
 */
function userSide(
  e: DecisionExchangeRow,
): { head: string; note: string | null } | null {
  switch (e.kind) {
    case "answer": {
      // The record's own rule (an answer is a pick): a row without one is a broken write.
      if (e.pick === null)
        throw new Error(`decision exchange ${e.id}: an answer without a pick`);
      return { head: `You picked ${e.pick}`, note: e.userText };
    }
    case "recorded":
      return {
        head:
          e.pick === null
            ? "You wrote (not sent)"
            : `You picked ${e.pick} (not sent)`,
        note: e.userText,
      };
    case "question":
      return { head: "You asked", note: e.userText ?? "" };
    case "update":
      return null;
  }
}

/**
 * When one side of an exchange was written, drawn the way a transcript turn
 * draws it: the transcript's own time action, floated at the end of the
 * side's first line and revealed only while the side is hovered — so the
 * side reads as a conversation turn, its text wrapping around the time.
 */
function SideTime({ at }: { at: Date }): ReactElement {
  return (
    <RowActions pin={null} float>
      {rowAction({ kind: "time", at: at.toISOString() })}
    </RowActions>
  );
}

/**
 * One exchange, drawn the way a conversation is: the user's side in the
 * transcript's user-turn card (their pick or kind of note, the note), then
 * the agent's reply or note below it, outside the card — marked new when the
 * user has not seen it. No "You" / "Agent" labels: the card says whose words
 * are whose, as in the transcript. Each side's time shows on hover at its
 * right, as a transcript turn's does.
 */
function Exchange({
  exchange: e,
  seenBefore,
}: {
  exchange: DecisionExchangeRow;
  seenBefore: Date | null;
}): ReactElement {
  const user = userSide(e);
  const unseen =
    e.agentAt !== null && (seenBefore === null || e.agentAt > seenBefore);
  const agent =
    e.agentText !== null ? (
      <Markdown>{e.agentText}</Markdown>
    ) : e.kind === "question" ? (
      <Text variant="caption" tone="muted">
        Waiting for the agent's answer.
      </Text>
    ) : null;
  return (
    <Stack gap="sm">
      {user !== null ? (
        <div className={rowActionsAnchor}>
          <UserMessageCard>
            <div className="flow-root">
              <SideTime at={e.createdAt} />
              <Stack gap="xs">
                <Text variant="label">{user.head}</Text>
                {user.note !== null && user.note !== "" ? (
                  <UserMessageText text={user.note} />
                ) : null}
              </Stack>
            </div>
          </UserMessageCard>
        </div>
      ) : null}
      {agent !== null ? (
        <div className={rowActionsAnchor}>
          <div className="flow-root">
            {/* At rest the new dot holds the line's end; the hover time
                floats in beside it. */}
            {unseen ? (
              <RowActions pin={null} float alwaysVisible>
                <NewMark />
              </RowActions>
            ) : null}
            {e.agentAt !== null ? <SideTime at={e.agentAt} /> : null}
            {agent}
          </div>
        </div>
      ) : null}
    </Stack>
  );
}
