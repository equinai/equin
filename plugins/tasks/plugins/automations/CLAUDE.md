# automations

Things that start agents with nobody clicking anything: `detect` finds work;
the automation files ONE task for it and launches its agent, and files nothing
more while that task is open (dependency upgrades, upstream merges, report
investigations).

There was once a second, **launch** kind (agents started on existing tasks a
person approved, a few at a time) for the Sidequest autopilot; it was removed
with it — background supervisors do that work now.

Design: `research/2026-10-07-global-automations.md`; triggers and prompt: `research/2026-10-07-global-automations-triggers-and-reports-v2.md`.

## Declaring one

```ts
// shared/config.ts of the plugin that knows what to watch (both runtimes)
export const depsUpgradesConfig = defineAutomationConfig("deps-upgrades", {
  push: "checks", trigger: "schedule",   // every automation ships off
  cadence: "week", weekday: "mon", at: "06:00",
  prompt: DEPS_UPGRADE_PROMPT, // `{{outdated}}` … `{{pushPolicy}}`
}, /* optional fields of its own */);

// server/internal/…
export const depsUpgradesAutomation = defineAutomation({
  id: "deps-upgrades", label: "Dependency upgrades", icon: symbol("upgrade"),
  description: "…", categoryId: DEPS_CATEGORY_ID,
  config: depsUpgradesConfig,
  mandate: (settings) => mandatePolicy([…]),   // what its agent may do
  supervisor: true,                            // optional: may become_supervisor
  watch: null,                                 // or "refire" — see A file-kind run
  triggers: { kinds: ["schedule"] },        // or { kinds: ["event", "schedule"], eventLabel }
  inProcess: "<why detect may hold a job slot for minutes>",
  sources: () => declaredUpdaters().map((u) => ({ id: u.id, label: u.id })),
  promptVariables: [{ name: "outdated", description: "…" }],
  detect: async ({ sources, settings, config, signal, partialFailure }) =>
    /* null, or */ ({ title, variables: { outdated }, sourceKeys, onFiled? }),
});
// server: contributions: [automationConfigRegistration(depsUpgradesConfig)], register: [depsUpgradesAutomation]
// web:    contributions: [...automationConfigContributions(depsUpgradesConfig)]
```

**Its config is one document per automation**, named by its id and stored under
this plugin's tree whichever plugin declares it:
`config/tasks/automations/<id>.origin.jsonc` is the committed default (the
prompt template included), the person's edits are their own override. Both
registrations are required (`config-v2:registrations-paired` catches a missing
half); the pane finds the document through `Automations.Config`. The common
fields are `enabled`, `push` (`never` | `safe` = only an uncontroversial change |
`checks`), `model` (one shared field object, so one `DynamicEnum.Options`),
`excludedSources`, `trigger` + the schedule (`cadence` hour/day/days/week/cron,
`at` local HH:MM, `everyDays`, `weekday`, `cron` UTC) + `settleMinutes`, and
`prompt`.

**The automation owns its job** (`automation.<id>`, singleton, `serial` — one
run at a time, so two runs can never both find no open task — `hold:
"minutes"`, main-only), so nothing can file around its settings.

- **Schedule.** The job's cron resolver reads the config (`automationCron`,
  `cadenceCron` converting the local time with the current UTC offset). A config
  change re-installs every schedule at once (`watchConfig` →
  `refreshJobSchedules`), no restart. Off, set to its event, or an invalid
  schedule ⇒ no cron (the catalog's `scheduleError` says why).
- **Event.** The declaring plugin calls the handle's `fire()` from the hot path
  that sees the event. While on and set to its event, it enqueues the singleton
  job with `runAt = min(now + settle, burstStart + 6 × settle)` — graphile's
  `replace` key mode moves the one pending row, so a burst is one run (re-queued
  at most every 30 s). Main only.
- **Wake** (whatever its trigger). The registry runs it at once
  (`RegisteredAutomation.wake`) when a task it filed with `watch: "refire"`
  settles (below).

### A run

1. Reads the config. Disabled ⇒ logs and stops.
2. Adopts `adoptLegacy`'s tasks (idempotent), then **dedupes**: a task this
   automation filed that is neither done nor dropped ⇒ stops. So an event
   storm while its agent works files nothing; the next run picks up what still
   qualifies.
3. Calls `detect` with only the INCLUDED sources, the settings and the whole
   config. `null` ⇒ stops. A source that fails calls `partialFailure(err)`.
4. Fills the prompt template with the filing's `variables` + `pushPolicy`
   (`pushPolicyPrompt` — the push-and-exit prompt config's words for the Push
   setting). A placeholder with no value throws — never a blank.
5. In ONE transaction: `createTask` (author `automation:<id>`, the spec's
   `mandate` on it), its category, its origin row. Then, when
   its `watch` is `"refire"`, the `automations.refire` code watcher on the
   task; then `onFiled(taskId)`, then `armTaskAutoStart` with the chosen model.

**`watch`** (required, beside `mandate`) says what watches the task
it files. `"refire"`: the task settling (done / dropped — the `settled` watch
event) wakes the automation at once and ends the watch, so the next piece of
work is filed without waiting for its next event or schedule (Report
investigations). `null`: nothing; the next scheduled or fired run looks again —
for an automation whose detection would re-file a dropped task's same work
(Dependency upgrades, Upstream merges).

Every automation's mandate grants `report.required` (each run's last message is handed back as its report).

**Supervisor mode (`supervisor: true`, opt-in).** Its agent may call
`become_supervisor` when the run's own work turns out too big for one context,
and run it as child tasks. The registry defines `automation:<id>:supervisor`
beside `automation:<id>` (`server/internal/mandates.ts`): the supervisor preset
(`supervisorPolicy({ push, root })`, `tasks/mandate-presets`), `extends:
supervisorMandate`, pushing on the automation's Push setting at the root and
on its workers, the root still reporting. The base mandate grants
`mandate.escalate` naming it (`tasks/supervisor-run`), so escalating never drops
the Push setting. The automation's prompt says when to use it. Dependency
upgrades opts in.

Every run logs one line to the `automations` log channel.

## The pane

Behavior (Enabled, Model, Push), Trigger (kind,
schedule presets / cron, or the settle wait), the `Automations.Section`
contributions for this automation (a render slot keyed by `automationId` —
e.g. an automation's own settings), Sources,
Prompt (the template; "Customized" when the user layer supplies it, Reset to
default through config_v2's `resetConfigField`; a template naming an unknown
variable is not saved), History (filed tasks; a row opens its task, whose
conversation ends with what its agent handed back).

## Where a task came from

`tasks_ext_origin` (entity extension of tasks, `core/internal/resources.ts`):
`{ taskId, automationId, sourceKeys, filedAt }`. A row PROVES an automation
filed the task; a task with none was filed and started by a person or an agent
acting for one. (The launch kind's `role: "launched"` rows and `releasedAt`
were dropped with it: they marked tasks a person filed, so they were not
filings.)
Who must report is the mandate's (`report.required`), never "was this task
automated". Read two ways from the one table:

- `automationTasks` (`automations.tasks`) — an automation's HISTORY: a window
  filterable by `automationId` (newest first), and point reads by task id.
- EXPOSED (`taskOriginShape.exposes`, served by
  `LiveColumns.Expose(tasksOrigin)`): `automationId` under the field id
  `origin` (`as` — what saved views name), in every list whose rows reach a
  task (the task list's Automation field), filtered, sorted and grouped there
  with no list code. A task with no row reads NULL — by hand, the "None"
  bucket. Its options are the live catalog's (`web/internal/presentation.ts`,
  `useOriginOptions`: each automation an info chip). A saved filter
  `origin = by-hand` (the old field's literal) is now `origin is empty`.

## Reads

- `automationsCatalog` (`automations.catalog`, external) — every registered
  automation with `enabled`, its trigger (supported kinds, current kind,
  words, `jobName`, installed `cron`, `scheduleError`), sources, prompt
  variables, `categoryId` and `openTaskId`. Re-pushed when an automation's
  config changes, it files a task, or a status transition opens or closes a
  filing (`catalogStatusMoved`, `server/internal/catalog-status.ts`, the same
  constant the open-task query filters on) — every such change in `server/`
  raises `catalogChanged()` (`server/internal/catalog-changed.ts`), which the
  serve turns into a recompute while subscribed. The origin table is a routed
  `reads`; `tasks_v` is a `notified` read (`network/live`), never routed:
  through the feed that view would recompute the catalog on every write to
  the tasks tree (every agent turn). The status reaches it only through
  `automations.task-status`. Declared `needsMachine` ("Automations") and
  served by the machine half (`machine/internal/catalog.ts`), since the
  automations it lists are config-bound until the config split; under an
  in-browser server the list and the detail pane show the message, and the
  `origin` options offer "By hand" only.
- `automationTasks` — see above.
- `automationsRoute` / `automationDetailRoute` (`automation/:automationId`).

## The person's attention

A trigger on `tasks.statusChanged` (`automations.task-status`):

- a filed task moving to `need_action` / `attempted` / `held` ⇒ a warning in the
  bell, linking to the automation's detail pane;
- it re-pushes the catalog (above).

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Automations in the agent manager: the Automations sidebar entry and list (a DataView over the catalog — trigger in words, next run, on/off, open task), the detail pane (Run now through Background activity; Behavior — enabled, model, push policy; Trigger — schedule presets or custom cron, or the event and its settle wait; the sections an automation contributes through Automations.Section; its sources; the Prompt template with Customized / Reset to default — PromptTemplateBlock, the same editor for any template field an automation declares; and the History of the tasks it filed or started — each row opening its task), the presentation of the exposed `origin` Automation field (its options the live catalog) in every list whose rows reach a task, and automationConfigContributions — how a declaring plugin registers its automation's config document (Automations.Config). Automations registry: defineAutomation declares something that files a task and launches its agent on its own, and owns its job (automation.<id>) — its config document (defineAutomationConfig: enabled, push policy, model, excluded sources, trigger — a schedule re-installed live on change, or an event whose bursts settle into one run — and the prompt template), the one-open-task dedupe (and, for an automation whose `watch` is refire, the automations.refire code watcher on each filed task, running it again as soon as that task settles), the filled prompt, the filing (task + category + tasks_ext_origin row in one transaction) and the armed launch. Exposes the filing automation to every list whose rows reach a task (the `origin` field), and notifies the bell when an automated task needs its person. The automations.catalog value and the automations.tasks collection (the origin side-table, an automation's history) are the machine half's.
- Web:
  - Slots:
    - `Automations.Config`
    - `Automations.Section`
    - `automations.actions`
    - `automation-detail.actions`
  - Slot contributors:
    - `Automations.Config` ← `infra.deps.updates`
    - `Automations.Config` ← `upstream`
    - `automations.actions` ← `primitives.pane`
    - `automation-detail.actions` ← `primitives.pane`
  - Contributes:
    - `DynamicEnum.Options` "Model"
    - `Pane.Register` "automation-detail"
    - `Pane.Register` "automations"
    - `Shell.Sidebar` "Automations"
    - `FieldPresentation.Register` "exposure:tasks_ext_origin"
    - `Notifications.Action` "review-automation"
  - Uses: 58 symbols — full list in [REFERENCE.md](./REFERENCE.md)
    - `primitives/css/ui-kit` ×8
    - `network/live/live-state` ×6
    - `primitives/pane` ×6
    - `network/live` ×4
    - `primitives/data-view` ×4
    - `config_v2` ×3
    - `conversations/model-provider` ×2
    - `infra/background/catalog` ×2
    - `infra/endpoints` ×2
    - `primitives/css/control-panel` ×2
    - `apps-core/tabs.useAppLink`
    - `fields/dynamic-enum/config.DynamicEnum`
    - `primitives/app-shell.opensPane`
    - `primitives/css/badge.Badge`
    - `primitives/css/fill.Fill`
    - `primitives/css/line.Line`
    - `primitives/css/placeholder.Placeholder`
    - `primitives/css/rigid.rigidClass`
    - `primitives/css/spacing.Stack`
    - `primitives/css/surface-parts.Part`
    - `primitives/css/text.Text`
    - `primitives/editable-field.useEditableField`
    - `primitives/loading.Loading`
    - `primitives/slot-render.defineRenderSlot`
    - `shell/notifications.Notifications`
    - `shell.Shell`
    - `tasks/task-detail.taskDetailPane`
    - `tasks.useTasksById`
    - `ui/icons.Icon`
  - Exports (values):
    - `automationConfigContributions`
    - `Automations`
    - `PromptTemplateBlock`
- Server:
  - Contributes:
    - `live.columns.expose` "tasks ← tasks_ext_origin"
    - `watchHandler` "automations.refire"
    - `mandateDefinitionSource` "automations"
    - `trigger` "automations.task-status"
    - `resource.declare` "automations.catalog"
    - `resource.declare` "automations.tasks"
    - `resource.declare` "automations.tasks:groups"
    - `resource.declare` "automations.tasks:rows"
  - Uses: 26 symbols — full list in [REFERENCE.md](./REFERENCE.md)
    - `tasks/tasks-core` ×5
    - `config_v2` ×3
    - `tasks/orchestration/watch` ×3
    - `database` ×2
    - `infra/jobs` ×2
    - `tasks/orchestration/mandate/definitions` ×2
    - `infra/entity-extensions.defineExtension`
    - `infra/events.Trigger`
    - `infra/warmup.defineWarmup`
    - `network/live.LiveColumns`
    - `primitives/log-channels.Log`
    - `shell/notifications.recordNotification`
    - `tasks/mandate-presets.supervisorPolicy`
    - `tasks/task-category.setTaskCategory`
    - `tasks.armTaskAutoStart`
  - DB schema: `plugins/tasks/plugins/automations/server/internal/tables.ts`
  - Entity extension of: `tasks/tasks-core` (table `tasks_ext_origin`)
  - Exports (types):
    - `Automation`
    - `AutomationDetectCtx`
    - `AutomationFiling`
    - `AutomationSpec`
  - Exports (values):
    - `automationConfigRegistration`
    - `defineAutomation`
    - `tasksOrigin`
  - Register: `defineJob('automations.task-status')`
  - Resources:
    - `automations.catalog` (push, notified, whole: every registered automation — declared in code, bounded by the composition, whole: what one automation watches — e.g. one per dependency updater, declared in code, whole: one automation's prompt variables — a handful, declared in code, capped: TRIGGER_KINDS.length)
    - `automations.tasks` (keyed, window)
    - `automations.tasks:groups` (push)
    - `automations.tasks:rows` (keyed, point)
- Machine:
  - Uses:
    - `network/live.serveCollection`
    - `network/live.serveValue`
- Core:
  - Uses: 25 symbols — full list in [REFERENCE.md](./REFERENCE.md)
    - `conversations/conversation-view/push-and-exit/capabilities` ×3
    - `conversations/model-provider` ×3
    - `config_v2` ×2
    - `network/live` ×2
    - `packages/list-bound` ×2
    - `fields/bool/config.boolField`
    - `fields/date/config.dateField`
    - `fields/dynamic-enum/config.dynamicEnumField`
    - `fields/enum/config.enumField`
    - `fields/int/config.intField`
    - `fields/json/config.jsonField`
    - `fields/multiline-text/config.multilineTextField`
    - `fields/string-list/config.stringListField`
    - `fields/text/config.textField`
    - `framework/plugin-id.asPluginId`
    - `infra/entity-extensions.defineExtensionShape`
    - `primitives/pane.defineRoute`
    - `tasks/tasks-core.tasksEntityRef`
  - Exports (types):
    - `AutomationConfigDefaults`
    - `AutomationConfigFields`
    - `AutomationEntry`
    - `AutomationSettings`
    - `AutomationSource`
    - `AutomationTaskRow`
    - `AutomationTrigger`
    - `Cadence`
    - `CadenceCron`
    - `ScheduleSettings`
    - `TriggerKind`
    - `Weekday`
  - Exports (values):
    - `automationDetailRoute`
    - `AutomationEntrySchema`
    - `automationModelField`
    - `AUTOMATIONS_CONFIG_PLUGIN_ID`
    - `automationsCatalog`
    - `AutomationSettingsSchema`
    - `AutomationSourceSchema`
    - `automationsRoute`
    - `AutomationTaskRowSchema`
    - `automationTasks`
    - `AutomationTriggerSchema`
    - `CADENCE_LABELS`
    - `cadenceCron`
    - `CADENCES`
    - `cadenceWords`
    - `defineAutomationConfig`
    - `labeledOptions`
    - `PromptVariableSchema`
    - `PUSH_POLICY_VARIABLE`
    - `readAutomationSettings`
    - `ScheduleSettingsSchema`
    - `SETTLE_MAX_WAIT_FACTOR`
    - `taskOriginShape`
    - `TRIGGER_KIND_LABELS`
    - `TRIGGER_KINDS`
    - `WEEKDAY_LABELS`
    - `WEEKDAYS`
- Cross-plugin:
  - Uses tokens:
    - `ui/tokens/color-palette --foreground`
    - `ui/tokens/color-palette --input`
    - `ui/tokens/density --space-sm`
    - `ui/tokens/density --space-xs`
    - `ui/tokens/font-family --font-mono`
    - `ui/tokens/shape --radius`
    - `ui/tokens/shape --spacing`
    - `ui/tokens/type-scale --font-scale`
    - `ui/tokens/type-scale --font-size-caption`
    - `ui/tokens/type-scale --font-weight-normal`
    - `ui/tokens/type-scale --line-height-caption`
  - Imported by:
    - `infra/deps/updates`
    - `tasks/background-supervisors/spend`
    - `upstream`

<!-- AUTOGENERATED:END -->
