import { defineServerContribution } from "@plugins/framework/plugins/server-core/core";

/** A user's answer to a decision, found for a citation — or why not. */
export type DecisionAnswerLookup =
  | {
      kind: "found";
      decisionId: string;
      label: string;
      exchangeId: string;
      /** The user's answer in words: the option picked, the note, or both. */
      words: string;
    }
  | { kind: "refused"; message: string };

/**
 * Where a `user_request.decision` citation is looked up: the plugin that owns
 * decisions answers whether the user answered decision `ref` (an id or a
 * label) of task `taskId`. Contributed rather than imported, so task-request
 * names no owner of decisions (and imports none of their dependencies).
 * Exactly one source: a second, or none, throws at the lookup.
 */
export interface DecisionAnswerSource {
  id: string;
  latestUserAnswer(ref: string, taskId: string): Promise<DecisionAnswerLookup>;
}

export const DecisionAnswers = defineServerContribution<DecisionAnswerSource>(
  "task-request.decision-answers",
  { docLabel: (s) => s.id },
);
