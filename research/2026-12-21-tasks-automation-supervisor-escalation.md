# Automations may escalate to supervisor mode

## Context

The Dependency upgrades run (task-1797854145-tuhlqj) found three follow-ups it
could do without a person, but could not run them: `become_supervisor` is gated
by `mandate.escalate`, which only the interactive preset grants, and the tool
always switches the task to the plain `supervisor` mandate — which would drop
the automation's own grants (`push.policy: checks` → `on-request`,
`report.required`). The user wants such an automation to switch itself to
supervisor mode and run those follow-ups as child tasks, its workers pushing on
the automation's Push setting.

## Design

1. **The escalate grant names its target.** `mandate.escalate`
   (`supervisor-run/plugins/capability`) carries a `MandateId` instead of
   `true`. Interactive grants `supervisorMandate.id`. `become_supervisor`
   reads the grant (`grantOf`), resolves the definition
   (`mandateDefinitionEntries`) and `setMandate`s it. Nothing else changes for
   interactive tasks.
2. **`supervisorPolicy(extra)` takes a push policy.** New `extra.push`
   (`PushPolicy`: never / safe / checks): the root gets it instead of
   `on-request`, and the workers below get it too (today they get none).
3. **Automations opt in: `supervisor: true` on `AutomationSpec`.** The
   registry defines a second mandate per opted-in automation,
   `automation:<id>:supervisor` (label "<Label> (supervisor)", `extends:
   supervisorMandate` so ownership, sections and the done count treat it as a
   supervisor), granting `supervisorPolicy({ push: settings.push, root:
   [report.required] })` — computed from current settings like the base one.
   The base `automation:<id>` mandate then also grants `mandate.escalate` →
   that id (added in `automations/mandates.ts`, like `context.compact`).
4. **Dependency upgrades opts in**, and its prompt (`DEPS_UPGRADE_PROMPT`)
   says when: follow-up work this run owns that needs no decision from a
   person and is too big for this context → `become_supervisor`, child tasks;
   a decision stays a flag, unrelated failures stay sidequests.

## Files

- `plugins/tasks/plugins/supervisor-run/plugins/capability/core/internal/capability.ts`
- `plugins/tasks/plugins/supervisor-run/server/internal/tool.ts`
- `plugins/tasks/plugins/mandate-presets/shared/policies.ts` (+ test)
- `plugins/tasks/plugins/automations/server/internal/{registry,define,mandates}.ts`
- `plugins/infra/plugins/deps/plugins/updates/server/internal/detect-job.ts`,
  `core/internal/upgrade-prompt.ts`
- CLAUDE.md of supervisor-run, capability, mandate-presets, automations, updates

## Verification

- `./equin test` on mandate-presets, supervisor-run, automations, deps/updates.
- `./equin build`; `query_db`/catalog shows `automation:deps-upgrades:supervisor`
  defined; policies test asserts its root/below grants.
