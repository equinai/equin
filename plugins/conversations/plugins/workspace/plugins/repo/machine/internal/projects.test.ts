import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "bun";
import type { Project } from "@plugins/conversations/plugins/workspace/core";
import { asUserPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import { addProject, slugOf, type ProjectRegistry } from "./projects";

function git(cwd: string, ...args: string[]): void {
  const r = spawnSync(["git", "-C", cwd, ...args], { stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
}

let dir: string;
let projects: Project[];
let registry: ProjectRegistry;

async function repo(name: string, branch = "main"): Promise<string> {
  const path = join(dir, name);
  git(dir, "init", "-q", "-b", branch, path);
  git(
    path,
    "-c",
    "user.email=t@e.st",
    "-c",
    "user.name=T",
    "commit",
    "-q",
    "--allow-empty",
    "-m",
    "init",
  );
  return path;
}

beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "repo-projects-")));
  projects = [];
  registry = {
    read: () => projects,
    write: async (next) => {
      projects = next;
    },
    appRepoRoot: await repo("app"),
  };
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("addProject", () => {
  test("registers a repository, its id the name's slug, its name the folder's by default", async () => {
    const path = await repo("My Game");
    const outcome = await addProject({ path, name: "" }, registry);
    expect(outcome).toEqual({
      kind: "added",
      project: {
        id: "my-game",
        name: "My Game",
        path: asUserPath(path),
        writePlaces: [],
      },
      spec: { kind: "repo", project: "my-game" },
    });
    expect(projects.map((p) => p.id)).toEqual(["my-game"]);
  });

  test("a taken id is made unique", async () => {
    await addProject({ path: await repo("one"), name: "Game" }, registry);
    const second = await addProject(
      { path: await repo("two"), name: "Game" },
      registry,
    );
    expect(second.kind === "added" && second.project.id).toBe("game-2");
  });

  test("refuses a folder that is not a git repository", async () => {
    const path = join(dir, "plain");
    await mkdir(path);
    const outcome = await addProject({ path, name: "" }, registry);
    expect(outcome).toMatchObject({ kind: "refused", status: 400 });
    expect(outcome.kind === "refused" && outcome.reason).toContain(
      "not a git repository",
    );
    expect(projects).toEqual([]);
  });

  test("refuses a folder inside a repository, naming its top level", async () => {
    const top = await repo("game");
    const sub = join(top, "src");
    await mkdir(sub);
    const outcome = await addProject({ path: sub, name: "" }, registry);
    expect(outcome.kind === "refused" && outcome.reason).toContain(top);
  });

  test("refuses a repository with no main branch", async () => {
    const path = await repo("trunk", "trunk");
    const outcome = await addProject({ path, name: "" }, registry);
    expect(outcome.kind === "refused" && outcome.reason).toContain(
      "no `main` branch",
    );
  });

  test("refuses this app's own repository, and its worktrees", async () => {
    const own = await addProject(
      { path: registry.appRepoRoot, name: "" },
      registry,
    );
    expect(own.kind === "refused" && own.reason).toContain(
      "this app's own repository",
    );
    const wt = join(dir, "app-wt");
    git(registry.appRepoRoot, "worktree", "add", "-q", "-b", "x", wt);
    const linked = await addProject({ path: wt, name: "" }, registry);
    expect(linked.kind === "refused" && linked.reason).toContain(
      "this app's own repository",
    );
  });

  test("refuses a repository already registered", async () => {
    const path = await repo("game");
    await addProject({ path, name: "Game" }, registry);
    const again = await addProject(
      { path: `${path}/`, name: "Other" },
      registry,
    );
    expect(again).toMatchObject({ kind: "refused", status: 409 });
    expect(projects).toHaveLength(1);
  });

  test("refuses a relative path", async () => {
    const outcome = await addProject({ path: "game", name: "" }, registry);
    expect(outcome).toMatchObject({ kind: "refused", status: 400 });
  });
});

describe("slugOf", () => {
  test("lowercase ascii and dashes, never empty", () => {
    expect(slugOf("  Héllo  World! ")).toBe("hello-world");
    expect(slugOf("!!!")).toBe("project");
  });
});
