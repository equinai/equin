import { and, desc, eq } from "drizzle-orm";
import { db, type DbExecutor } from "@plugins/database/server";
import { taskIdKind } from "@plugins/tasks/plugins/task-ids/core";
import {
  DecisionAnswers,
  type DecisionAnswerLookup,
} from "@plugins/tasks/plugins/task-request/server";
import { decisionIdKind, userAnswerOf } from "../../core";
import { _decisionExchanges, _decisions } from "./tables";

/**
 * The user's answer to decision `ref` (its id, or a label of task `taskId`) —
 * what an agent cites as `add_task`'s `user_request.decision`
 * (tasks/task-request): their latest pick, or their latest note when they
 * picked no option. A note may be a question rather than an ask; its words are
 * recorded verbatim, so a reader sees which. Only a decision of the filer's own
 * task: another task's answer is not this filer's to relay.
 */
export async function latestUserAnswer(
  ref: string,
  taskId: string,
  exec: DbExecutor = db,
): Promise<DecisionAnswerLookup> {
  const task = taskIdKind.parse(taskId);
  const [decision] = await exec
    .select({
      id: _decisions.id,
      taskId: _decisions.taskId,
      label: _decisions.label,
      options: _decisions.options,
    })
    .from(_decisions)
    .where(
      decisionIdKind.is(ref)
        ? eq(_decisions.id, ref)
        : and(eq(_decisions.taskId, task), eq(_decisions.label, ref)),
    )
    .limit(1);
  if (decision === undefined)
    return {
      kind: "refused",
      message: `no decision ${JSON.stringify(ref)} on your task (${taskId}).`,
    };
  if (decision.taskId !== task)
    return {
      kind: "refused",
      message: `${decision.id} belongs to ${decision.taskId}, not to your task (${taskId}): cite a decision your own task asked.`,
    };
  const exchanges = await exec
    .select({
      id: _decisionExchanges.id,
      kind: _decisionExchanges.kind,
      pick: _decisionExchanges.pick,
      userText: _decisionExchanges.userText,
    })
    .from(_decisionExchanges)
    .where(eq(_decisionExchanges.decisionId, decision.id))
    .orderBy(desc(_decisionExchanges.createdAt));
  const answer = userAnswerOf(exchanges, decision.options);
  if (answer === null)
    return {
      kind: "refused",
      message: `the user has not answered ${decision.label} (${decision.id}) yet: no option picked, no note written.`,
    };
  return {
    kind: "found",
    decisionId: decision.id,
    label: decision.label,
    exchangeId: answer.exchangeId,
    words: answer.words,
  };
}

export const decisionAnswerSource = DecisionAnswers({
  id: "decisions",
  latestUserAnswer: (ref, taskId) => latestUserAnswer(ref, taskId),
});
