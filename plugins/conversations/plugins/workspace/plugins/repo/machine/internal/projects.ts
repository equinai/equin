import { basename, isAbsolute } from "node:path";
import { realpath } from "@plugins/packages/plugins/timed-fs/core";
import { asUserPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import {
  findProject,
  type Project,
  type WorkspaceSpec,
} from "@plugins/conversations/plugins/workspace/core";
import { createKeyedMutex } from "@plugins/packages/plugins/keyed-mutex/core";
import { gitIn, MAIN_BRANCH } from "./git";

/** What `addProject` needs from around it: the registry and this app's own repository. */
export interface ProjectRegistry {
  /** The registered projects now. */
  read(): readonly Project[];
  /** Replace the list (config_v2's write, so Settings → Config lists it too). */
  write(next: Project[]): Promise<void>;
  /** This app's own checkout — never registrable as a project. */
  appRepoRoot: string;
}

/** Why a folder cannot be registered, as the HTTP status that says it. */
export type AddProjectOutcome =
  | { kind: "added"; project: Project; spec: WorkspaceSpec }
  | { kind: "refused"; status: 400 | 409; reason: string };

const refuse = (status: 400 | 409, reason: string): AddProjectOutcome => ({
  kind: "refused",
  status,
  reason,
});

/**
 * Register a repository as a project, after checking the folder: an absolute
 * path to the top level of a git work tree, with a local `main` branch, not
 * this app's own repository (any of its checkouts), and not registered
 * already. The id is the name's slug, made unique among the registered ones;
 * the name defaults to the folder's.
 *
 * Adds run one at a time in this process (the registry's read-then-write),
 * so two cannot both read the same list and one drop the other.
 */
export async function addProject(
  input: { path: string; name: string },
  registry: ProjectRegistry,
): Promise<AddProjectOutcome> {
  return addMutex.run("projects", () => addProjectNow(input, registry));
}

const addMutex = createKeyedMutex("workspace.add-project");

async function addProjectNow(
  input: { path: string; name: string },
  registry: ProjectRegistry,
): Promise<AddProjectOutcome> {
  const path = input.path.trim();
  if (!isAbsolute(path)) {
    return refuse(400, `"${path}" is not an absolute path.`);
  }
  const top = await gitIn(path, [
    "rev-parse",
    "--path-format=absolute",
    "--show-toplevel",
  ]);
  if (top.exitCode !== 0) {
    return refuse(
      400,
      `${path} is not a git repository (${top.stderr.trim() || top.ended}).`,
    );
  }
  const real = await realpath(path);
  if (top.stdout.trim() !== real) {
    return refuse(
      400,
      `${path} is inside a git repository but not its top level — pick ${top.stdout.trim()} instead.`,
    );
  }
  const main = await gitIn(path, [
    "rev-parse",
    "--verify",
    "--quiet",
    `refs/heads/${MAIN_BRANCH}`,
  ]);
  if (main.exitCode !== 0) {
    return refuse(
      400,
      `${path} has no \`${MAIN_BRANCH}\` branch: agents branch from it and land on it. Create it first.`,
    );
  }
  if ((await commonDirOf(path)) === (await commonDirOf(registry.appRepoRoot))) {
    return refuse(
      400,
      `${path} is this app's own repository: agents work on it in a worktree workspace, not as a project.`,
    );
  }
  const projects = registry.read();
  for (const p of projects) {
    if ((await realpathOrNull(p.path)) === real) {
      return refuse(409, `${path} is already registered as "${p.name}".`);
    }
  }
  const name = input.name.trim() || basename(real);
  const project: Project = {
    id: uniqueId(slugOf(name), projects),
    name,
    path: asUserPath(real),
    writePlaces: [],
  };
  await registry.write([...projects, project]);
  return {
    kind: "added",
    project,
    spec: { kind: "repo", project: project.id },
  };
}

async function commonDirOf(path: string): Promise<string> {
  const r = await gitIn(path, [
    "rev-parse",
    "--path-format=absolute",
    "--git-common-dir",
  ]);
  if (r.exitCode !== 0) {
    throw new Error(
      `git rev-parse --git-common-dir in ${path} failed (${r.ended}): ${r.stderr.trim()}`,
    );
  }
  return realpath(r.stdout.trim());
}

// A registered folder since moved or deleted cannot be the one being added.
async function realpathOrNull(path: string): Promise<string | null> {
  try {
    return await realpath(path);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/** A name as an id: lowercase ASCII letters, digits and dashes. */
export function slugOf(name: string): string {
  const slug = name
    .normalize("NFKD")
    // Accents fall away with their base letter kept (é → e).
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug === "" ? "project" : slug;
}

function uniqueId(base: string, projects: readonly Project[]): string {
  if (!findProject(projects, base)) return base;
  for (let n = 2; ; n++) {
    const id = `${base}-${n}`;
    if (!findProject(projects, id)) return id;
  }
}
