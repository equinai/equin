import { resolve } from "node:path";
import { HOME_DIR } from "@plugins/infra/plugins/paths/plugins/data-root-layout/core";
import { folderGrantsDir } from "@plugins/infra/plugins/launcher/plugins/agent-write-places/core";
import { inFolder } from "@plugins/infra/plugins/launcher/plugins/granted-folders/core";
import { envName } from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import { defineGuard } from "../define-guard";
import type { FileInput } from "../types";
import { worktreeContextOf } from "../worktree-root";

export const mainEditsGuard = defineGuard<FileInput>({
  name: "main-edits",
  matcher: ["Write", "Edit", "NotebookEdit"],
  check(input, ctx) {
    // NotebookEdit names its file `notebook_path` and carries no `file_path`:
    // read as absent, every notebook edit passed unchecked.
    let f = input.file_path ?? input.notebook_path;
    if (!f) return null;
    if (!f.startsWith("/")) f = resolve(ctx.cwd, f);

    // Where the edit REALLY lands: the workspace is the workspace by its
    // real path (a link in it to elsewhere is not the workspace; its real
    // spelling is), and nothing below may pass a path that lands in main —
    // a link the agent made in its worktree, `main-slots/current/<ns>`.
    const landing = ctx.landingOf(f);
    if (landing.kind === "workspace") return null;
    const workRoot = ctx.workRoot;

    // Before the allowances, so a plan file gets this message and not the
    // general refusal (nothing of `~/.claude` is on a launch's write list).
    if (f.startsWith(`${HOME_DIR}/.claude/plans/`)) {
      return {
        blocked: `Do not edit plan files directly (${f}).`,
        hint: "Use the `plan` skill instead — it writes the plan doc to the correct location.",
        skipEpilogue: true,
      };
    }

    // Before the allowances: a granted folder may hold it (`~/Library`), and
    // an agent that writes it grants itself every folder it likes.
    // No flaw: a write list says what is open, and this is the one place that
    // stays closed inside an open one.
    // By real path on both sides: the home, or `~/Library`, may be a link.
    const record = ctx.landingOf(
      folderGrantsDir(HOME_DIR, process.platform),
    ).real;
    if (inFolder(landing.real, record)) {
      return {
        blocked: `Refusing to edit ${f} — it is the record of the folders the user granted, which no agent writes.`,
        hint: 'Ask for a folder with request_permission({ permission: "folder.write", scope: { path }, reason }).',
        skipEpilogue: true,
      };
    }

    if (landing.kind === "elsewhere") {
      // The launch's own write list (`GuardContext.launchPlaces`), the one
      // value the Bash sandbox is given too — its `files` places: scratch,
      // `/tmp`, the output folder, the folders the user granted. Not its `tools` places (the data root, the
      // git dir, tool caches): commands write there, a hand edit does not.
      // Compared by real path, each place resolved the same way (`/tmp` is
      // `/private/tmp`).
      if (ctx.launchPlaces?.holdsFile(landing.real)) return null;

      // `/tmp` is a symlink to `/private/tmp` on macOS, so the scratchpad the
      // harness hands agents surfaces as its resolved `/private/tmp/...` form.
      if (/^\/(private\/)?tmp\//.test(f)) return null;

      // Declared data dirs the entry point resolved for us — host-global user
      // content that lives outside every checkout on purpose. The `/` in the
      // prefix is load-bearing: without it a sibling named `<dir>-scratch`
      // would pass the same test, the same reason `resolvePrototypeFile`
      // compares against `root + sep`. Spelled or real: a data dir reached
      // through a link is still that dir.
      if (
        [f, landing.real].some((p) =>
          ctx.writableDataDirs.some((d) => p === d || p.startsWith(`${d}/`)),
        )
      ) {
        return null;
      }
    }

    const projectsPrefix = `${HOME_DIR}/.claude/projects/`;
    if (landing.kind === "elsewhere" && f.startsWith(projectsPrefix)) {
      const rest = f.slice(projectsPrefix.length);
      // Persisted Workflow scripts the Workflow tool tells agents to edit in
      // place: ~/.claude/projects/<slug>/<session>/workflows/scripts/**
      if (rest.includes("/workflows/scripts/")) {
        return null;
      }
    }

    // Re-base a path in main (its checkout or a slot) onto the worktree for
    // the hint — but only when it is genuinely in main. A path inside ANOTHER
    // agent's worktree must not be re-based (it would compose a nonsense path).
    const relPath =
      landing.kind === "main" &&
      worktreeContextOf(workRoot) !== null &&
      worktreeContextOf(landing.real) === null &&
      landing.rest !== ""
        ? landing.rest
        : null;

    // Built from the same values the checks above read, so the message can
    // never advertise an allowlist the guard does not actually apply.
    const places = ctx.launchPlaces;
    const allowlist = (
      places === null
        ? [`workspace ${workRoot}`, "/tmp", ...ctx.writableDataDirs]
        : [
            `workspace ${workRoot}`,
            // Not the places inside main (the repository's git dir): the
            // list opens them to the agent's commands, never to an edit.
            ...places.writePlaces
              .filter((p) => p.use === "files" && p.path !== workRoot)
              .map((p) => p.path),
            ...ctx.writableDataDirs,
          ]
    ).join(", ");

    const inWorktree = worktreeContextOf(workRoot) !== null;
    const worktreeHint = `Your worktree IS your working copy of the repo — it contains everything the main repo does, including .claude/skills/ and .claude/settings.json. Edit those files at ${workRoot}/.claude/** instead of the shared root.`;
    // Where the file should go instead, for a path that is not the repo's:
    // the two places a launch hands every agent.
    const placesHint =
      places === null
        ? null
        : `Where files go: a file only this session needs (a log, a probe, a screenshot, a test fixture) in $${envName("SCRATCH")} (${ctx.scratch.dir}); a file meant to last (a film, an export, a generated document) in $${envName("OUTPUT")}/<topic>/ (${places.outputDir}/<topic>/ — reuse the topic's folder if it exists, \`mkdir -p\` it otherwise). Nowhere else in the home directory without the user: when the file must go in another folder, call request_permission({ permission: "folder.write", scope: { path: "<the folder>" }, reason }) and end your turn.`;

    return {
      blocked: `Refusing to edit ${f} — this path is not in the allowlist (${allowlist}).`,
      hint: relPath
        ? `Edit \`${workRoot}${relPath}\` instead — your worktree IS your working copy of the repo.`
        : landing.kind === "main" && inWorktree
          ? worktreeHint
          : (placesHint ??
            (inWorktree
              ? worktreeHint
              : `Write inside your workspace (${workRoot}) or /tmp instead.`)),
    };
  },
});
