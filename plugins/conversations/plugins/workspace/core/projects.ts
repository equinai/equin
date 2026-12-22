import { z } from "zod";
import { defineConfig, type ConfigValues } from "@plugins/config_v2/core";
import { dirPathField } from "@plugins/fields/plugins/directory-path/plugins/config/core";
import { listField } from "@plugins/fields/plugins/list/plugins/config/core";
import {
  parsedTextField,
  textField,
} from "@plugins/fields/plugins/text/plugins/config/core";

/**
 * A project id: a non-empty slug of lowercase ASCII letters, digits and
 * single dashes. It keys a `repo` workspace spec, a catalog choice and the
 * project's land lock FILE (`<id>.lock`), so the config refuses anything that
 * could be empty or name a path (`/`, `..`) before it is stored.
 */
export const ProjectIdSchema = z
  .string()
  .regex(
    /^[a-z0-9]+(-[a-z0-9]+)*$/,
    "A project id is lowercase letters, digits and single dashes (e.g. my-game)",
  );

// The external repositories agents can work in: each one a `repo` workspace
// choice (`{ kind: "repo", project: id }`). Added from the Workspace pill's
// "Add a repository…" (POST /api/workspace/projects, which checks the folder
// first) or edited here in Settings → Config. Design:
// research/2026-12-09-global-external-repo-supervisors.md.
export const projectsConfig = defineConfig({
  name: "projects",
  fields: {
    projects: listField({
      label: "Repositories",
      description:
        "External git repositories (not equin) agents can run in. Each runs a task in its own git worktree branched from the repository's main; work lands by fast-forwarding main.",
      itemFields: {
        id: parsedTextField(ProjectIdSchema, {
          label: "Id",
          description:
            "Lowercase letters, digits and dashes; unique among the repositories.",
          default: "repository",
        }),
        name: textField({ label: "Name" }),
        path: dirPathField({ label: "Repository folder (absolute)" }),
        // Yours to declare, never read from the repository's own files (an
        // agent edits those): each folder joins the write list of every
        // agent launched in this repository (launcher/agent-write-places).
        writePlaces: listField({
          label: "Folders its tools write",
          description:
            "Folders outside the repository that its tools keep state in (absolute; for a Godot project, ~/Library/Application Support/Godot spelled in full). In the Agent Bash sandbox (on by default, macOS), an agent working in this repository can write only to its checkout, its scratch and temp folders, the Agent output folder, the usual tool caches and these.",
          itemFields: {
            path: dirPathField({ label: "Folder (absolute)" }),
          },
          default: [],
        }),
      },
      default: [],
    }),
  },
});

/** One registered repository (an item of `projectsConfig.projects`). */
export type Project = ConfigValues<
  typeof projectsConfig.fields
>["projects"][number];

/**
 * The registered projects, refused loudly when two share an id — a config
 * list cannot declare its items unique, and a shared id would make a `repo`
 * spec (and the land lock) name two repositories. Every reader of the list
 * goes through it (or {@link findProject}, which does).
 */
export function registeredProjects(
  projects: readonly Project[],
): readonly Project[] {
  const seen = new Map<string, Project>();
  for (const p of projects) {
    const other = seen.get(p.id);
    if (other)
      throw new Error(
        `Two repositories in Settings → Config → projects share the id "${p.id}" ("${other.name}" at ${other.path} and "${p.name}" at ${p.path}): give each its own id.`,
      );
    seen.set(p.id, p);
  }
  return projects;
}

/**
 * The registered project `id` names, or `undefined` when none does (a
 * project removed in Settings since a task named it). The one lookup, so
 * every reader asks the same question of the same list.
 */
export function findProject(
  projects: readonly Project[],
  id: string,
): Project | undefined {
  return registeredProjects(projects).find((p) => p.id === id);
}
