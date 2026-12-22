# workspace

**Where a conversation runs.** Every attempt carries a `WorkspaceSpec`
(`attempts.workspace`, decoded by its zod schema): `{kind: "worktree"}` — the
agent's own git checkout of this repo, with a forked DB —
`{kind: "scratch", profile, input}` — a plain directory holding only what its
scratch profile provides — or `{kind: "repo", project}` — a git worktree of a
registered external repository (`plugins/repo`). Design:
[`research/2026-10-13-global-agent-workspaces-and-sonata-transcription.md`](../../../../research/2026-10-13-global-agent-workspaces-and-sonata-transcription.md),
repo: [`research/2026-12-09-global-external-repo-supervisors.md`](../../../../research/2026-12-09-global-external-repo-supervisors.md).

- `core/` — the closed set as data: `WorkspaceKind`, `WorkspaceCapability`,
  `WORKSPACE_KINDS` (what each kind offers, and whether a task's subtasks
  follow it — `followsSubtasks`: a stated repo or worktree row is followed down the tree, a scratch one is skipped — and which git repository
  it is a checkout of — `repository`: `equin`, `project` or `null`, read by
  attempt-work's `repositoryOf` and code-explorer's `objectStoreRoot`),
  `WorkspaceSpecSchema`,
  and the capability reads (`hasCapability`, `missingCapability` — the reason a
  server git read answers as its typed unresolved state for a workspace
  without it, never a throw, `workspaceAllows` for a web slot host).
  - `projectsConfig` (`projects.ts`) — the registered external repositories
    (`{ id, name, path }`), registered server- and web-side here; read by
    `parseWorkspaceSpec` and the catalog, which a child plugin's code cannot
    be (a parent never imports its child). Added from the Workspace pill (Add
    a repository…, `plugins/repo`'s endpoint) or edited in Settings → Config.
    Each id is a slug (`ProjectIdSchema`, refused by the config itself: it
    names the land lock file); `findProject(projects, id)` is the one lookup
    and `registeredProjects` the one list read — both refuse two entries
    sharing an id, naming them.
  - `choiceKeyOf(spec)` — the one identity of a workspace choice
    (`worktree`, `scratch:<profile>`, `repo:<project>`); every choice carries
    it as `key`, and every list of choices keys by it.
- `server/` — **portable**: it runs on every host, the
  demo's in-browser server included.
  - The open set: `ScratchProfile.define(defineScratchProfile({…}))`, and
    `workspaceOfConversation` for a profile's MCP tools.
  - `parseWorkspaceSpec(spec)` — a new attempt's spec, validated (and
    normalized) before any write: an unknown scratch profile, an input its
    profile refuses, or a project not registered, throws. Pure over the scratch-profile registry, so a
    task's workspace is set and refused where the task is filed (the launch
    option) as well as at launch.
  - The `WorkspaceImpl` contract and the `Workspace` registry (`define` /
    `get` / `all`, like `Runtime`). The conversation lifecycle calls through it
    and never names a kind: `onCommit` (writes on the launch transaction),
    `prepare` (in the durable spawn job), `onFinish` (after commit), `launch`
    (the `LaunchFragment` — typed setting sources, MCP servers and a settings
    fragment each runtime renders its own way), `checkResumable`. Its impls
    are desktop-only (the kind sub-plugins register them from non-portable
    barrels), so on a host without the computer the registry is empty and a
    launch path reaching it throws `Unknown workspace kind` — loudly. The
    registry itself is still here, not in a `machine/` half, because its
    caller, the conversation lifecycle (`conversations/server`), is a `server/`
    barrel, which may not import a `machine/` one; it moves once the launch
    lifecycle does.
- `workspace.catalog` (core declaration, served here) — every workspace a task
  can name: the worktree, then one choice per scratch profile (label, owner
  plugin via `registeringPlugin()`, MCP tool count, `unavailable` when its
  input has no defaults), then one per registered project. `notified` from
  `watchConfig(projectsConfig)`. Readers never name a profile or a project.
- **`Workspace.Reclaimed`** — what a plugin keeps per attempt (an SDK
  agent's state) goes with the attempt's workspace. Every reaper calls
  `announceWorkspacesReclaimed(attemptIds)` once it deleted workspaces (the
  worktree sweep in `debug/worktree-cleanup`'s `reapAttempt`, the scratch
  and repo reapers); every plugin with per-attempt state contributes
  `WorkspaceReclaimed({ id, onReclaimed })`. Neither side names the other. A
  server contribution, not a trigger event: the worktree sweep runs in a
  supervised child, which collects contributions but must not enqueue. Every
  handler runs even after one throws; then one error names the failures.
- `plugins/<kind>/` — one impl per kind, registered with `Workspace.define`.
- `plugins/launch-option/` — the Workspace task launch option (which workspace
  a task's next attempt runs in).

**A workspace path is `<root of its kind>/<attemptId>`** — impls declare only
their `root()`; `Workspace.pathFor` / `Workspace.resolvePath` derive the path
and its inverse, so `basename(path) === attempt.id` holds for every kind. The
attempt column holding it is still named `worktreePath` (renaming it touches
~90 files across web and server).

**Capabilities.** `git` — a git checkout of some repository with a `main`
(worktree and repo; held exactly when `repository !== null`, a test says so):
review, commits graph, edited files, the explorer, op status. `equin-source`
— equin's own source (worktree only): its plugin tree and push ledger
(plugin-changes). `db-fork`, `build` — equin's forked database and build.
How work LEAVES a workspace is `lands`, not a capability: the push-and-exit
flow and `recordDelivery`'s refusal read `lands === "equin-push"`.

**Gating.** Conversation-view slot contributions declare `requires:
WorkspaceCapability[]` (required); the hosts render one only where
`workspaceAllows`. The web reads the kind from tasks-core's
`attemptWorkspaces` lookup collection — not a field of the `attempts` row, which
the C39 old-bundle check pins. A server git read is reachable for any workspace (a file
link names any checkout, a pane opens by URL), so a missing capability is an
answer, never a throw: edited-files and commits-graph answer a scratch dir
`unresolved(missingCapability(kind, "git"))`. Every git read serves a repo
workspace from its own repository (by `repository`): attempt-work and the
commits graph against the project's `main` (`repositoryOf`, its refs heard
through the checkout as `attempt-work.repository-refs`), code-explorer's reads
from its object store; a scratch one is refused (`not-a-checkout` /
`no-checkout`).

**No cycle with tasks-core.** tasks-core's field record imports this `core`, so
`server/` reads the attempt's workspace with raw SQL (`workspace-of.ts`) rather
than tasks-core's table handles, and adoption resolves the workspace in the
status reconciler, not in tasks-core.

Orthogonal to the runtime (tmux | sdk): a runtime sees only the cwd and the
`LaunchFragment`.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Workspace web presence: eagerly registers the boot-preloaded workspace.catalog live value (every workspace a task can name) so boot-snapshot can hydrate it before first paint; registers the projects config (the external repositories agents can run in) for Settings → Config. Agent workspaces — where a conversation runs (a git worktree, a scratch directory, or a worktree of a registered external repository): the WorkspaceImpl contract and the per-kind registry the conversation lifecycle calls through (path, commit, prepare, finish, launch fragment, resumability), the scratch-profile registry feature plugins contribute to and parseWorkspaceSpec over it (a new attempt's spec, validated before any write), the projects config (the external repositories a `repo` workspace runs in) and the workspace.catalog live value (every workspace a task can name, notified as projects change), the conversation → workspace lookup, and the Workspace.Reclaimed announcement (every reaper calls announceWorkspacesReclaimed once it deleted attempts' workspaces; every plugin keeping per-attempt state contributes a handler that frees it).
- Web:
  - Contributes: `ConfigV2.WebRegister` "projects"
  - Uses: `config_v2.ConfigV2`
- Server:
  - Contributes:
    - `resource.declare` "workspace.catalog"
    - `ConfigV2.Register` "projects"
  - Uses:
    - `config_v2.ConfigV2`
    - `config_v2.getConfig`
    - `config_v2.watchConfig`
    - `database.db`
    - `network/live.serveValue`
  - Exports (types):
    - `LaunchContext`
    - `LaunchFragment`
    - `LaunchGuards`
    - `LaunchMcpServer`
    - `LaunchPermissions`
    - `Resumability`
    - `ScratchProfileDef`
    - `SettingSource`
    - `WorkspaceAt`
    - `WorkspaceImpl`
    - `WorkspacePrepareCtx`
    - `WorkspaceReclaimedHandler`
  - Exports (values):
    - `announceWorkspacesReclaimed`
    - `defineScratchProfile`
    - `findWorkspaceOfConversation`
    - `parseWorkspaceSpec`
    - `ScratchProfile`
    - `Workspace`
    - `workspaceOfConversation`
    - `WorkspaceReclaimed`
  - Resources: `workspace.catalog` (push, notified, whole: the worktree, one entry per registered scratch profile (fixed at boot) and one per registered repository (added one by one by the user) — a handful, capped: WorkspaceCapabilitySchema.options.length)
- Core:
  - Uses:
    - `config_v2.ConfigValues`
    - `config_v2.defineConfig`
    - `fields/directory-path/config.dirPathField`
    - `fields/list/config.listField`
    - `fields/text/config.parsedTextField`
    - `fields/text/config.textField`
    - `network/live.liveValue`
    - `packages/list-bound.cappedList`
    - `packages/list-bound.wholeList`
    - `ui/icons.symbol`
    - `ui/icons.SymbolRef`
  - Exports (types):
    - `Project`
    - `WorkspaceCapability`
    - `WorkspaceChoice`
    - `WorkspaceKind`
    - `WorkspaceKindState`
    - `WorkspaceLanding`
    - `WorkspaceRepository`
    - `WorkspaceSpec`
  - Exports (values):
    - `choiceKeyOf`
    - `DEFAULT_WORKSPACE`
    - `findProject`
    - `hasCapability`
    - `missingCapability`
    - `ProjectIdSchema`
    - `projectsConfig`
    - `registeredProjects`
    - `satisfiesCapabilities`
    - `WORKSPACE_CAPABILITIES`
    - `WORKSPACE_KINDS`
    - `workspaceAllows`
    - `WorkspaceCapabilitySchema`
    - `workspaceCatalog`
    - `WorkspaceChoiceSchema`
    - `WorkspaceKindSchema`
    - `WorkspaceLandingSchema`
    - `WorkspaceSpecSchema`
- Cross-plugin:
  - Imported by: 34 plugins — full list in [REFERENCE.md](./REFERENCE.md)
    - `conversations` ×12
    - `apps` ×7
    - `tasks` ×6
    - `debug` ×3
    - `review` ×2
    - `auth/privileged-access/folder-write`
    - `code-explorer`
    - `hints/ask`
    - `primitives/prompt-editor`
- Test helpers:
  - Server: `@plugins/conversations/plugins/workspace/server/testing`
    - `installWorkspaceImpl` — Sets `impl` as its kind's workspace, replacing any registered one — for a test, which runs without the plugin register phase and may share the module with other suites.
    - `resetScratchProfiles` — Clears the profile registry (tests).
    - `resetWorkspaceRegistry` — Clears the registry.
- Sub-plugins:
  - **`launch-option`** — Workspace picker as a launch option: where the task's agent runs — the worktree, one of the registered scratch profiles, or one of the registered repositories — on the task-draft composer (a pill…
  - **`repo`** [1 sub-plugin] — The repo workspace: a conversation runs in its own git worktree of a registered external repository (`state/repo-workspaces/<attemptId>`, on claude-web/<attemptId> from the repository's main) — no…
  - **`scratch`** [exempt] — The scratch workspace: a conversation runs in a plain directory (`state/workspaces/<attemptId>`) holding only its scratch profile's CLAUDE.md and inputs — no git, DB fork or build. Launched with the…
  - **`worktree`** [test helpers] [exempt] — The worktree workspace: a conversation runs in its attempt's git checkout of this repo (`.claude/worktrees/<id>`), with a forked DB and config dir — checked out by the supervised worktree.prepare…

<!-- AUTOGENERATED:END -->
