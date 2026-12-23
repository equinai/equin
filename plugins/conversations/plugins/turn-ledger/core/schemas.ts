import { z } from "zod";

/**
 * What a ledger row carries to the agent:
 * - `turn` — a message the user wrote (the prompt input, a template, Send);
 * - `answer` — an AskUserQuestion answer, typed once its menu is dismissed;
 * - `push-and-exit` — the configured wrap-up prompt;
 * - `launch` — the prompt a conversation was launched with, recorded with the
 *   conversation itself and delivered as its launch message — so it echoes
 *   from the moment the conversation exists, like any held turn. One born
 *   `returned` was never sent: text a fork or a rewind put in the composer that
 *   no record says a person typed (`recordUntypedDrafts`);
 * - `event` — something the app tells the agent: what happened elsewhere, for
 *   a watching agent (tasks/orchestration/watch), another agent's message, or
 *   that the error which stopped it is over (runtime-sdk's resume). The sender
 *   hands the raw body and the
 *   ledger wraps what is typed in the `<equin-event>` envelope
 *   (`wrapEventTurn`, core/event-envelope.ts), so the transcript draws it as an
 *   event, never as something the user wrote;
 * - `compact` — the `/compact` an agent asked for itself
 *   (conversations/self-compact), typed as is once its turn ended.
 *
 * Only `turn` rows emit `conversation.userTurnSent` (a launch's prompt is
 * already announced by `conversationCreated`).
 */
export const TurnKindSchema = z.enum([
  "turn",
  "answer",
  "push-and-exit",
  "launch",
  "event",
  "compact",
]);
export type TurnKind = z.infer<typeof TurnKindSchema>;

/**
 * Whose message a turn is. `person`: theirs to the agent — what they wrote,
 * answered or picked, or the wrap-up instruction they gave (`push-and-exit`:
 * configured words, sent as theirs). `app`: the app's, or an agent's through
 * it, also when a person clicked what sends it (Resume on a stopped agent).
 * `launcher`: whoever launched the conversation, which the row does not say (a
 * Home prompt and a job's template are both `launch`; tasks/task-request
 * records what a person typed for one).
 */
export type TurnSender = "person" | "app" | "launcher";

/** The one place a kind says who it is from; a new kind cannot be added without it. */
const TURN_SENDER = {
  turn: "person",
  answer: "person",
  "push-and-exit": "person",
  launch: "launcher",
  event: "app",
  compact: "app",
} as const satisfies Record<TurnKind, TurnSender>;

/** The kinds of turn that are from `S`. */
export type TurnKindFrom<S extends TurnSender> = {
  [K in TurnKind]: (typeof TURN_SENDER)[K] extends S ? K : never;
}[TurnKind];

/**
 * What a sender states about a turn: who it is from, and a kind of theirs. An
 * app sender cannot record its text as a person's `turn` without writing
 * `from: "person"`. A `launch` is no sender's: it is recorded with its
 * conversation.
 */
export type TurnOrigin =
  | { from: "person"; kind: TurnKindFrom<"person"> }
  | { from: "app"; kind: TurnKindFrom<"app"> };

/** Whether a turn of this kind is from a person ({@link TURN_SENDER}). */
export function isFromPerson(kind: TurnKind): kind is TurnKindFrom<"person"> {
  return TURN_SENDER[kind] === "person";
}

/**
 * What a turn of each kind does to a STOPPED conversation (`gone` / `done`:
 * no agent to type into). `true` — the turn resumes it and waits, held, for
 * the agent to come up: a person's own message to a conversation they left is
 * them continuing it, as the Resume button would. `false` — the turn is
 * refused (the accept's `stopped` outcome) and no row is written: an automatic
 * turn never reopens what its agent ended, nor does a wrap-up (Push & Exit
 * asks a running agent to finish), an answer's question died with the agent,
 * and a launch is always held by a `starting` row. A Record, so a new
 * kind cannot be added without deciding.
 */
const RESUMES_STOPPED: Record<TurnKind, boolean> = {
  turn: true,
  "push-and-exit": false,
  answer: false,
  launch: false,
  event: false,
  compact: false,
};

/** Whether a turn of this kind resumes a stopped conversation ({@link RESUMES_STOPPED}). */
export function resumesStopped(kind: TurnKind): boolean {
  return RESUMES_STOPPED[kind];
}

/**
 * What becomes of a turn the user takes back — Stop before the agent replied, a
 * rewind to it, or a failed one they do not retry (Dismiss, for all but
 * `draft`):
 * - `draft` — out of the session, its text back in the composer: a message to
 *   edit and send again. A `launch` too: the prompt the user stopped to fix (the
 *   row does not say who wrote it; tasks/task-request checks that before its
 *   words count as the user's).
 * - `discard` — out of the session, nothing in the composer: configured words
 *   the user only clicked, one click away.
 * - `keep` — not the user's draft, and nobody would send it again: Stop
 *   interrupts the turn and leaves it in the session, where the agent reads it
 *   with the next message; one still held is delivered once the agent is up. An
 *   `answer` is the agent's own header and option labels around the pick; an
 *   interrupted `compact` is a command that did not run, and nothing to read.
 *
 * The composer's text is recorded as the user's words when sent, so only
 * `draft` may reach it. A Record, so a new kind cannot be added without
 * deciding.
 */
const TAKEN_BACK = {
  turn: "draft",
  launch: "draft",
  "push-and-exit": "discard",
  answer: "keep",
  event: "keep",
  compact: "keep",
} as const satisfies Record<TurnKind, "draft" | "discard" | "keep">;

/** Whether the text of a turn of this kind goes back to the composer ({@link TAKEN_BACK}). */
export function returnsToDraft(kind: TurnKind): boolean {
  return TAKEN_BACK[kind] === "draft";
}

/** Whether Stop leaves a turn of this kind where it is ({@link TAKEN_BACK}). */
export function staysOnStop(kind: TurnKind): boolean {
  return TAKEN_BACK[kind] === "keep";
}

/**
 * Where one turn stands. Every verdict comes from an event — the runtime's
 * send, the agent's confirmation (`turn_started`: its CLI started the turn),
 * the agent going away, or Stop — never a timer.
 *
 * - `held` — the conversation was still `starting`, or Stop took it back out of
 *   the CLI's queue; delivered once the agent can take it (as the launch prompt,
 *   or sent once it is up).
 * - `typing` — being sent to the agent.
 * - `typed` — the agent's socket took it; waiting on its CLI to start it. A
 *   busy agent's CLI holds it in its command queue until the next tool
 *   boundary or the turn's end: the web shows it as Queued.
 * - `accepted` — the agent confirmed taking THIS turn: its `turn_started`
 *   echoed the row's id when its CLI started it (for a busy agent: at the
 *   next tool boundary or the turn's end).
 * - `returned` — Stop rewound it, or took it back while held: it is out of the
 *   session (its text in the web draft when {@link returnsToDraft}).
 * - `failed` — it never reached the agent (a resume that was refused, a socket
 *   error), the agent went away before its CLI started it, or Stop asked for it back
 *   and the CLI did not say whether it had read it. Retry.
 * - `withdrawn` — a `failed` turn the user took back instead of retrying
 *   (the card's Copy to draft, or Dismiss); its error stays for history. A
 *   late confirmation of it still makes it `accepted` (the agent's word is the
 *   truth), unlike Stop's `returned`.
 *
 * A confirmation always wins, over `failed` too.
 */
export const TurnStateSchema = z.enum([
  "held",
  "typing",
  "typed",
  "accepted",
  "returned",
  "failed",
  "withdrawn",
]);
export type TurnState = z.infer<typeof TurnStateSchema>;

/** The states a user may Retry from. */
export const RETRYABLE_TURN_STATES = [
  "failed",
] as const satisfies readonly TurnState[];

/**
 * The states whose outcome is decided — swept by retention a week later. Only
 * two late facts still move one: Stop's `returned` (out of `accepted`) and a
 * confirmation (out of `withdrawn`), neither of which reopens it.
 */
export const SETTLED_TURN_STATES = [
  "accepted",
  "returned",
  "withdrawn",
] as const satisfies readonly TurnState[];
