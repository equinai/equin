import { z } from "zod";
import { jsonField } from "@plugins/fields/plugins/json/plugins/config/core";
import { textField } from "@plugins/fields/plugins/text/plugins/config/core";
import { defineExtensionShape } from "@plugins/infra/plugins/entity-extensions/core";
import { liveCollection } from "@plugins/network/plugins/live/core";
import { defineIdKind } from "@plugins/ids/core";

/** One recorded part of a person's typed words (`task_request_person_words.id`). */
export const personWordsIdKind = defineIdKind({
  prefix: "ptw",
  label: "Typed words",
  shape: "uuid",
});

/** The fewest words a `said` citation quotes: a word or two ("yes", "go on")
 * is in almost every conversation, so it would prove no ask. */
export const SAID_MIN_WORDS = 3;

/** Words quoted as the user's own, long enough to prove something. */
export const SaidWordsSchema = z
  .string()
  .trim()
  .refine((s) => s.split(/\s+/).length >= SAID_MIN_WORDS, {
    message: `quote at least ${SAID_MIN_WORDS} words of the user's message: a word or two ("yes", "go") is found in almost any conversation`,
  });

/**
 * What an agent cites when it files a task the user asked for (`add_task`'s
 * `user_request`): the user's own words in the filing conversation, or a
 * decision of the filer's task the user answered. Checked by the server before
 * the task is written — never taken on the agent's word.
 */
export const UserRequestCitationSchema = z.union([
  z
    .object({
      said: SaidWordsSchema.describe(
        `The user's own words (at least ${SAID_MIN_WORDS}), copied verbatim from a message they typed in THIS conversation, or from your task's prompt where they typed it (not a template around their words). Matched case-insensitively, whitespace-collapsed, as a substring.`,
      ),
    })
    .strict(),
  z
    .object({
      decision: z
        .string()
        .trim()
        .min(1)
        .describe(
          "A decision of your task the user answered, with a pick or a note of their own: its id (`dec-…`) or its label (`D23`). Their pick and its note, or their latest note when they picked no option, are recorded as the user's words.",
        ),
    })
    .strict(),
]);
export type UserRequestCitation = z.infer<typeof UserRequestCitationSchema>;

/** Where the user's ask was found — the record a reader opens to check it. */
export const UserRequestEvidenceSchema = z.discriminatedUnion("kind", [
  /** A message the user typed (turn-ledger kind `turn`). */
  z.object({ kind: z.literal("turn"), turnId: z.string() }),
  /**
   * The prompt the filing conversation was launched with (turn-ledger kind
   * `launch`), in words a person typed for its task — a composer said so
   * (`personWords`, recorded as the `task_request_person_words` row named).
   */
  z.object({
    kind: z.literal("launch"),
    turnId: z.string(),
    personWordsId: z.string(),
  }),
  /** The user's answer in a decision's thread. */
  z.object({
    kind: z.literal("decision"),
    decisionId: z.string(),
    label: z.string(),
    exchangeId: z.string(),
  }),
]);
export type UserRequestEvidence = z.infer<typeof UserRequestEvidenceSchema>;

/**
 * The words a person typed into a composer, sent beside the text the composer
 * submits (a launch prompt, a drafted card, a saved description): each one a
 * verbatim part of that text — the whole of it for a plain prompt, only the
 * typed context for a form that wraps it in a template. Empty, or absent on
 * the wire, for text the app wrote: such a prompt credits nobody. The server
 * refuses a part the text does not hold.
 */
export const PersonWordsSchema = z
  .array(z.string().refine((s) => s.trim() !== "", "an empty typed part"))
  .max(16);
export type PersonWords = z.infer<typeof PersonWordsSchema>;

/** The first typed part `text` does not hold verbatim, or null when it holds
 *  them all — checked by every endpoint before it writes (a 400). */
export function missingPersonWord(
  text: string,
  parts: PersonWords | undefined,
): string | null {
  return (parts ?? []).find((part) => !text.includes(part)) ?? null;
}

/** Where a person's words were typed (`task_request_person_words.source`):
 *  a launch prompt (fixed once sent), or the task's description (counted
 *  while the description is unchanged, or when the launch prompt checked holds
 *  that whole text). */
export const PersonWordsSourceSchema = z.enum(["launch", "description"]);
export type PersonWordsSource = z.infer<typeof PersonWordsSourceSchema>;

// The `tasks_ext_user_request` entity-extension table (1:1 per task): written
// once, by `add_task`, when the filing agent cited a user request the server
// found. No row on an agent-filed task = no user request recorded. A task a
// person filed has none either: its author (`human`) already says who asked.
export const taskUserRequestShape = defineExtensionShape({
  key: "taskId",
  fields: {
    /** The filing conversation, where the evidence lives. */
    conversationId: textField(),
    evidence: jsonField({ schema: UserRequestEvidenceSchema }),
    /** The user's words the evidence holds: the quoted part of their turn, or
     *  their decision answer (pick, note or both). */
    words: textField(),
  },
});

// Each task's recorded user request, by task id (lookup only).
export const taskUserRequests = liveCollection("task-user-requests", {
  from: taskUserRequestShape,
  id: "taskId",
});
