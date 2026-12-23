# task-request

Who asked for a task is a **recorded fact**, never the filing agent's words.
Before it, provenance was free text: an agent wrote "the user asked for this"
in a task it filed on a supervisor's one-line prompt (task-1797377284-yd0qlg),
and supervisors — who rank user asks above agent findings — had no way to tell.

- **The filer is already recorded** (`tasks.author_kind` /
  `author_conversation_id`, tasks-core's `TaskAuthor`). What was missing is
  whether the user asked.
- **`add_task`'s `user_request`** cites where the user asked, and the server
  checks it before anything is written (`verifyUserRequest`):
  - `{ said: "<words>" }` (3+ words) — a message the user typed in the
    filing conversation holds them (core's `findSaid`, the one rule for a
    quote attributed to the user, also behind a prototype mapping's `said`:
    accepted `turn` rows; case-insensitive, whitespace-collapsed substring).
    Quoted lines (`> …`, the transcript's Quote action) are the agent's.
    An event turn (a supervisor's message), an AskUserQuestion `answer` (its
    header and option labels are the agent's) and a push-and-exit prompt
    never count.
  - …or the filing conversation's `launch` prompt holds them AND a person
    typed them for the filer's task (`task_request_person_words`, below).
    The launch row alone does not say who wrote the prompt (a Home prompt
    and Investigate's template around a report are both `launch`), so both
    are required: words typed for the task that never reached this agent, or
    a template this agent was launched with, never count alone. Evidence
    `{ kind: "launch", turnId, personWordsId }`.
  - `{ decision: "dec-…" | "D23" }` — a decision of the filer's own task with
    an answer of the user's: their latest pick, or their latest note when they
    picked no option (they often answer in a sentence). A note may be a
    question; its words are recorded verbatim, so a reader sees which.
  - Not found → the filing is refused. Found → `tasks_ext_user_request` holds
    the filing conversation, the evidence (turn id, or decision + exchange)
    and the user's words, written in the task's own transaction.
- **Readers derive `whoAsked`** (core) from the author and that row:
  `user-filed` (a person filed it), `user-asked` (cited and found), `agent`
  (an agent, nothing cited — whatever the text says), `system`.
  - every tree line (`task_tree`, the digest, the system prompt's tree):
    `user filed` / `user asked` / `agent-filed`;
  - the task header's **Who asked** row (`WhoAskedRow`);
  - the task's own agents: the `who-asked` system-prompt section, which says
    so beside the task's text (words in Settings → Config, Who asked).
- **`task_request_person_words` — what a person typed, recorded where it
  is typed.** Only a request that names the typed words writes a row:
  `personWords` (core's `PersonWordsSchema`: verbatim parts of the text it
  comes with, else a 400 — `missingPersonWord`; the web side derives them
  with `typedParts`, which leaves out `<ui-context>` chips — a picked
  element's on-page text, maybe an agent's message, is never typed). Two
  sources:
  - `launch` — `POST /api/tasks/launch` (`recordLaunchWords`, appended; a
    sent prompt never changes). The web's `useTaskLaunch` takes a
    `LaunchPrompt` `{ text, personWords }`, so every launch surface says:
    `typedPrompt(text)` for a composer sent whole (Home prompt, the asks), the
    typed context for a form that wraps it in a template (`LaunchAgentForm`,
    New app, Image Studio), `[]` for app text.
  - `description` — the task's description, with the text it was typed into
    (`for_text`), counted only while the description still IS that text, or
    when the launch prompt being checked holds that whole text
    (`recordDescriptionWords`): a new task's from `POST /api/tasks/launch`
    and the draft form's cards (`POST /api/tasks/chain`: Wish, menu bar,
    `+`), and the description editor's saves (`PATCH /api/tasks/:id`, in the
    transaction that writes it). An editor save is credited only when the
    description it replaces was the person's already (or empty): an editor
    cannot tell typed words from kept ones, so a typo fix on an agent's
    description credits nothing.

  Safe by construction: a path that says nothing (an automation, a saved
  agent, a supervisor session, Investigate's server template) records
  nothing, and its prompt credits nobody; any rewrite of the description —
  an agent's `edit_task`, which writes nothing here, included — leaves the
  `description` record pointing at text the task no longer has. A seeded
  suggestion the person sends (the Home tour's first request) counts as
  theirs: launching it is asking for it.
  Retention keeps every accepted `launch` turn (one per conversation), the
  app's templates included.
- **A relayed ask is the relayer's.** A worker filing from its supervisor's
  brief, or a sub-supervisor under a root the user filed, cites nothing: the
  tree already shows the user-filed task it hangs under.

A launch prompt the user took back (Stop, a rewind, a failed launch copied to
the draft) went to their composer, so a later message may repeat it. A quote it
holds counts only with a person-typed record, exactly as in the prompt itself
(`takenBackLaunchesSaying`). So does a prompt that reached the composer from
another conversation: a fork (or a rewind to a line copied from a fork's source)
records what it put there that no record says a person typed (turn-ledger's
`recordUntypedDrafts`), a message with no ledger row included. The typed words
themselves need no copy: they hang on the task, which a fork shares. Known
limits: text the user copies by hand, and a rewind refused after its text
already went back to the composer.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Reads back who asked for a task: the task header's Who asked row (WhoAskedRow) — for a task an agent filed, You with the words of yours it cited, or the agent when it cited none; registers the Who asked instructions config (Settings → Config). Who asked for a task, as a recorded fact rather than the filing agent's words. Owns the tasks_ext_user_request side-table: the user request an agent cited when filing (`add_task`'s `user_request`) — a turn the user wrote in the filing conversation that holds the quoted words, or its launch prompt when a person typed those words for the task (the task_request_person_words table: words a composer sent as typed by the person — recordLaunchWords and recordDescriptionWords, from the launch, chain and update endpoints; a description record counts while the description is unchanged or when the launch prompt holds that whole text — so a prompt no path says a person typed credits nobody), or a decision of the filer's task the user answered (looked up through the DecisionAnswers contribution, which the owner of decisions provides) — checked by verifyUserRequest before the task is written and recorded with the user's words. Served as task-user-requests (by task id); every tree line says who asked (`user filed`, `user asked`, `agent-filed` — the who-asked digest annotation); and a task an agent filed tells its own agents who asked (the `who-asked` system-prompt section, its words the Who asked instructions config).
- Web:
  - Contributes:
    - `ConfigV2.WebRegister` "agent-instructions"
    - `IdKinds.Kind` "ptw"
  - Uses:
    - `config_v2.ConfigV2`
    - `ids.IdKinds`
    - `network/live.useLive`
    - `primitives/css/fill.Fill`
    - `primitives/css/spacing.Stack`
    - `primitives/css/text.SectionLabel`
    - `primitives/css/text.Text`
  - Exports (values): `WhoAskedRow`
- Server:
  - Contributes:
    - `ConfigV2.Register` "agent-instructions"
    - `ids.kind` "ptw"
    - `resource.declare` "task-user-requests:rows"
    - `treeDigestAnnotation` "who-asked"
    - `conversations.system-prompt.section` "who-asked"
  - Uses:
    - `config_v2.ConfigV2`
    - `config_v2/prompts.renderConfigPrompt`
    - `conversations/system-prompt.SystemPrompt`
    - `conversations/turn-ledger.citableTurns`
    - `database.db`
    - `database.DbExecutor`
    - `database/sql-column.parsedText`
    - `ids.idColumn`
    - `ids.IdKinds`
    - `infra/entity-extensions.defineExtension`
    - `network/live.serveCollection`
    - `tasks/orchestration/tree-digest.TreeDigest`
    - `tasks/tasks-core._tasks`
    - `tasks/tasks-core.getConversation`
    - `tasks/tasks-core.getTask`
  - DB schema: `plugins/tasks/plugins/task-request/server/internal/tables.ts`
  - Entity extension of: `tasks/tasks-core` (table `tasks_ext_user_request`)
  - Exports (types):
    - `DecisionAnswerLookup`
    - `DecisionAnswerSource`
    - `VerifiedUserRequest`
  - Exports (values):
    - `_personWords`
    - `DecisionAnswers`
    - `personWordsOf`
    - `recordDescriptionWords`
    - `recordLaunchWords`
    - `recordUserRequest`
    - `tasksUserRequest`
    - `verifyUserRequest`
  - Resources: `task-user-requests:rows` (keyed, point)
- Core:
  - Uses:
    - `config_v2.defineConfig`
    - `config_v2/prompts.promptField`
    - `conversations/turn-ledger.CitableTurn`
    - `conversations/turn-ledger.findLaunchTurnSaying`
    - `conversations/turn-ledger.findUserTurnSaying`
    - `conversations/turn-ledger.saysWords`
    - `conversations/turn-ledger.takenBackLaunchesSaying`
    - `fields/json/config.jsonField`
    - `fields/text/config.textField`
    - `ids.defineIdKind`
    - `infra/entity-extensions.defineExtensionShape`
    - `network/live.liveCollection`
    - `primitives/ui-context.splitUiContext`
  - Exports (types):
    - `PersonWords`
    - `PersonWordsRow`
    - `PersonWordsSource`
    - `SaidLookup`
    - `SaidSources`
    - `UserRequestCitation`
    - `UserRequestEvidence`
    - `WhoAsked`
  - Exports (values):
    - `findSaid`
    - `missingPersonWord`
    - `personWordsIdKind`
    - `PersonWordsSchema`
    - `PersonWordsSourceSchema`
    - `SAID_MIN_WORDS`
    - `SaidWordsSchema`
    - `taskUserRequests`
    - `taskUserRequestShape`
    - `typedParts`
    - `UserRequestCitationSchema`
    - `UserRequestEvidenceSchema`
    - `WHO_ASKED_WORDS`
    - `whoAsked`
    - `whoAskedPromptsConfig`
- Cross-plugin:
  - Imported by:
    - `apps/home/new-app`
    - `apps/image-studio/thread`
    - `apps/prototypes/compare`
    - `primitives/launch`
    - `tasks`
    - `tasks/decisions`
    - `tasks/task-description`
    - `tasks/task-draft-form`
    - `tasks/task-header`

<!-- AUTOGENERATED:END -->
