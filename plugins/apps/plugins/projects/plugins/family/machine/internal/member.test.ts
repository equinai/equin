import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ProjectManifestRead } from "../../core";
import { asUserPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import { memberOf } from "./member";

const root = mkdtempSync(join(tmpdir(), "projects-member-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const project = {
  id: "game",
  name: "game",
  path: asUserPath(root),
  writePlaces: [],
};

function manifest(
  app: { dir: string; name?: string } | null,
): ProjectManifestRead {
  return { kind: "ok", commands: [], app } as ProjectManifestRead;
}

describe("a registered project as an app", () => {
  test("no app block, a missing or an invalid manifest: not an app", async () => {
    expect(await memberOf(project, manifest(null))).toBeUndefined();
    expect(await memberOf(project, { kind: "missing" })).toBeUndefined();
    expect(
      await memberOf(project, { kind: "invalid", reason: "bad json" }),
    ).toBeUndefined();
  });

  test("an app not built yet opens its tab; once built, the game", async () => {
    const app = manifest({ dir: "build/web", name: "Game" });
    const before = await memberOf(project, app);
    expect(before).toMatchObject({ key: "game", name: "Game" });
    expect(before?.opensContent).toBeUndefined();

    mkdirSync(join(root, "build/web"), { recursive: true });
    writeFileSync(join(root, "build/web/index.html"), "<title>game</title>");
    expect((await memberOf(project, app))?.opensContent).toBe(true);
  });
});
