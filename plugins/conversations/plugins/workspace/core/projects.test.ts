import { describe, expect, test } from "bun:test";
import { asUserPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import {
  findProject,
  ProjectIdSchema,
  projectsConfig,
  registeredProjects,
  type Project,
} from "./projects";

const project = (id: string, name: string): Project => ({
  id,
  name,
  path: asUserPath(`/repos/${name}`),
  writePlaces: [],
});

describe("project ids", () => {
  test("a slug: lowercase letters, digits and single dashes", () => {
    for (const ok of ["game", "my-game", "a1-b2"])
      expect(ProjectIdSchema.safeParse(ok).success).toBe(true);
    for (const bad of ["", "../x", "a/b", "Game", "-a", "a--b", "a.lock"])
      expect(ProjectIdSchema.safeParse(bad).success).toBe(false);
  });

  test("the config refuses an item whose id is not one", () => {
    const projects = projectsConfig.fields.projects.schema;
    expect(
      projects.safeParse([{ id: "../escape", name: "X", path: "/x" }]).success,
    ).toBe(false);
    expect(
      projects.safeParse([{ id: "ok", name: "X", path: "/x" }]).success,
    ).toBe(true);
  });

  test("two repositories sharing an id are refused, naming both", () => {
    const list = [project("game", "Game"), project("game", "Other")];
    expect(() => registeredProjects(list)).toThrow(
      /share the id "game" \("Game" .* and "Other"/,
    );
    expect(() => findProject(list, "game")).toThrow("share the id");
    expect(findProject([project("game", "Game")], "game")?.name).toBe("Game");
  });
});
