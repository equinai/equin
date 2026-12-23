import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { ConfigV2 } from "@plugins/config_v2/server";
import { IdKinds } from "@plugins/ids/server";
import { personWordsIdKind, whoAskedPromptsConfig } from "../core";
import { taskUserRequestsServed } from "./internal/resource";
import { whoAskedDigestAnnotation } from "./internal/annotation";
import { whoAskedSection } from "./internal/system-prompt";

export { tasksUserRequest } from "./internal/tables";
export { recordUserRequest, verifyUserRequest } from "./internal/verify";
export {
  personWordsOf,
  recordDescriptionWords,
  recordLaunchWords,
} from "./internal/person-words";
export { _personWords } from "./internal/tables";
export type { VerifiedUserRequest } from "./internal/verify";
export { DecisionAnswers } from "./internal/decision-answers";
export type {
  DecisionAnswerLookup,
  DecisionAnswerSource,
} from "./internal/decision-answers";

export default {
  description:
    "Who asked for a task, as a recorded fact rather than the filing agent's words. Owns the tasks_ext_user_request side-table: the user request an agent cited when filing (`add_task`'s `user_request`) — a turn the user wrote in the filing conversation that holds the quoted words, or its launch prompt when a person typed those words for the task (the task_request_person_words table: words a composer sent as typed by the person — recordLaunchWords and recordDescriptionWords, from the launch, chain and update endpoints; a description record counts while the description is unchanged or when the launch prompt holds that whole text — so a prompt no path says a person typed credits nobody), or a decision of the filer's task the user answered (looked up through the DecisionAnswers contribution, which the owner of decisions provides) — checked by verifyUserRequest before the task is written and recorded with the user's words. Served as task-user-requests (by task id); every tree line says who asked (`user filed`, `user asked`, `agent-filed` — the who-asked digest annotation); and a task an agent filed tells its own agents who asked (the `who-asked` system-prompt section, its words the Who asked instructions config).",
  contributions: [
    ConfigV2.Register({ descriptor: whoAskedPromptsConfig }),
    IdKinds.Kind({ kind: personWordsIdKind }),
    ...taskUserRequestsServed.declare,
    whoAskedDigestAnnotation,
    whoAskedSection,
  ],
} satisfies ServerPluginDefinition;
