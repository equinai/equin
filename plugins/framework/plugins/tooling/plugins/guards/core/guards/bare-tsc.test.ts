import { describe, expect, test } from "bun:test";
import { createContext } from "../context";
import type { Verdict } from "../types";
import { REPO_ROOT } from "@plugins/infra/plugins/paths/plugins/repo-root/core";
import { bareTscGuard } from "./bare-tsc";

function kind(command: string, cwd: string = REPO_ROOT): Verdict["kind"] {
  return (bareTscGuard.check({ command }, createContext(cwd)) as Verdict).kind;
}

// A directory in no git repo: classifyRepo walks up from it and finds none.
const OUTSIDE = "/";

describe("bare-tsc guard", () => {
  describe("the TypeScript compiler run over a checkout is denied", () => {
    for (const cmd of [
      "npx tsc --noEmit -p .",
      "bunx tsc --noEmit -p .",
      "npm exec tsc -- --noEmit -p .",
      "npm exec -- tsc --noEmit -p tsconfig.json",
      "bun x tsc --noEmit",
      "bun run tsc --noEmit",
      "pnpm tsc --noEmit",
      "yarn tsc",
      "npx -p typescript tsc --noEmit",
      "tsc --noEmit -p .",
      "./node_modules/.bin/tsc --noEmit",
      "node node_modules/.bin/tsc --noEmit -p .",
      "node node_modules/typescript/lib/tsc.js -p .",
      "bun node_modules/typescript/bin/tsc -p .",
      "timeout 300 npx tsc --noEmit -p . 2>&1 | grep error | head",
      "cd plugins && npx tsc --noEmit -p ..",
      "npx tsc@5.6 --noEmit -p .",
      "npx tsc --listFilesOnly -p .",
      "npx tsc -b",
      "env FOO=1 npx tsc --noEmit",
      "echo . | xargs tsc --noEmit -p",
      "npx tsc --noEmit plugins/foo/a.ts",
      // ESLint: the root config is type-aware (projectService).
      "npx eslint .",
      "bunx eslint plugins/foo/a.ts",
      "npm exec eslint .",
      "./node_modules/.bin/eslint plugins",
      "node node_modules/eslint/bin/eslint.js .",
      "npx -p tsc eslint",
      // Bun 1.5's own type checker and type-aware linter, skipping the script.
      "bun check --no-script",
      "bun check --no-script -i plugins/foo",
      "bun lint --no-script --type-aware",
      "bun lint --no-script --type-aware --timing -f json",
      "cd plugins/wish && bun check",
      "cd plugins/wish && bun lint --type-aware",
      "bun --cwd=plugins/wish check",
      "bun --no-script check",
      "bun --no-script lint --type-aware",
      "bun check --no-script --all",
      "bun check --no-script --aot --explain=json",
      "bun check --no-script --threads 4",
      "npx eslint --rule 'no-console: off' plugins/foo/a.ts",
    ]) {
      test(cmd, () => expect(kind(cmd)).toBe("deny"));
    }
    test("a project flag naming the checkout from outside it", () => {
      expect(kind(`npx tsc --noEmit -p ${REPO_ROOT}`, OUTSIDE)).toBe("deny");
      expect(
        kind(`npx tsc --noEmit --project ${REPO_ROOT}/tsconfig.json`, OUTSIDE),
      ).toBe("deny");
    });
  });

  describe("everything else passes", () => {
    for (const cmd of [
      "npx tsc --version",
      "bunx tsc -v",
      "tsc --help",
      "npx tsc --showConfig -p .",
      "./equin check type-check",
      "npx prettier --check .",
      "bun install",
      // Routed by the root package.json to ./equin check type-check.
      "bun check",
      "bun lint",
      "bun lint --type-aware",
      "bun run check",
      "bun check foo.ts",
      // Prints only, or no types.
      "npx eslint --version",
      "npx eslint --print-config a.ts",
      "bun lint --no-script --rules",
      "bun lint --no-script --doctor",
      "bun check --no-script --help",
      "cd plugins/wish && bun lint",
      "npx eslint /tmp/x.ts",
      "npx eslint --rule 'no-console: off' /tmp/x.ts",
      "bun lint --no-script --type-aware -f json /tmp/x.ts",
      "rg -n tsc plugins",
      "echo npx tsc --noEmit",
      "npm test",
      "npm run tsc-foo",
      "bun run typecheck",
      "npx tsc --noEmit /tmp/x.ts",
      "npx tsc -p /tmp/proj",
      "cd /tmp/proj && npx tsc --noEmit",
    ]) {
      test(cmd, () => expect(kind(cmd)).toBe("allow"));
    }
    test("tsc outside any equin checkout", () => {
      expect(kind("npx tsc --noEmit -p .", OUTSIDE)).toBe("allow");
    });
    test("bun check / lint outside any equin checkout", () => {
      expect(kind("bun check --no-script", OUTSIDE)).toBe("allow");
      expect(kind("bun lint --no-script --type-aware", OUTSIDE)).toBe("allow");
    });
  });
});
