import { describe, expect, test } from "bun:test";
import ts from "typescript";
import {
  createSourceAnalysis,
  readRepoCompilerOptions,
} from "@plugins/framework/plugins/tooling/plugins/checks/plugins/source-analysis/core";
import { TARGETS, unlistedClients } from "./clients";

// Fixture repo: the real path of the two targets (stubbed), made-up plugins
// under `fx/`, read through the same analysis the check uses.
const BASE: Record<string, string> = {
  "tsconfig.json": `{ "compilerOptions": { "module": "ESNext", "moduleResolution": "bundler", "noEmit": true, "paths": { "@plugins/*": ["./plugins/*"] } } }`,
  [TARGETS.define.rel]:
    "export const ExternalService = (s) => s;\nexport function defineExternalService(spec) { return spec; }\n",
  "plugins/integrations/plugins/billing/server/index.ts":
    'export { ExternalService, defineExternalService } from "./internal/service";\n',
};
const BILLING = "@plugins/integrations/plugins/billing/server";
const CLIENT = `import { defineExternalService } from "${BILLING}";\nexport const acme = defineExternalService({ id: "acme" });\n`;
const barrel = (from: string) =>
  `import { ExternalService } from "${BILLING}";\nimport { acme as handle } from "${from}";\nexport default { contributions: [ExternalService(handle)] };\n`;

async function run(files: Record<string, string>): Promise<string[]> {
  const all = { ...BASE, ...files };
  const repo = {
    has: (rel: string) => Object.hasOwn(all, rel),
    read: (rel: string) => Promise.resolve(all[rel] ?? null),
  };
  const analysis = createSourceAnalysis({
    ts,
    files: repo,
    parse: ({ rel, src }) =>
      Promise.resolve(
        ts.createSourceFile(rel, src, ts.ScriptTarget.Latest, true),
      ),
    compilerOptions: await readRepoCompilerOptions(ts, repo),
  });
  return unlistedClients(
    ts,
    analysis,
    (grepArg) => {
      const re = new RegExp(grepArg);
      return Promise.resolve(
        Object.entries(all)
          .filter(([rel, src]) => rel.endsWith(".ts") && re.test(src))
          .map(([rel, src]) => ({ rel, src })),
      );
    },
    (rel) => !rel.endsWith(".test.ts"),
  );
}

describe("billing:client-in-catalogue", () => {
  test("a client a server or machine barrel lists passes, under any name", async () => {
    for (const half of ["server", "machine"])
      expect(
        await run({
          "fx/a/server/internal/service.ts": CLIENT,
          [`fx/a/${half}/index.ts`]: barrel("../server/internal/service"),
        }),
      ).toEqual([]);
  });

  test("a client nobody lists is named, a same-named listed one aside", async () => {
    expect(
      await run({
        "fx/a/server/internal/service.ts": CLIENT,
        "fx/b/server/internal/service.ts": CLIENT,
        "fx/b/server/index.ts": barrel("./internal/service"),
      }),
    ).toEqual(["fx/a/server/internal/service.ts:2: acme"]);
  });

  test("listing it outside a barrel contributes nothing", async () => {
    expect(
      await run({
        "fx/a/server/internal/service.ts": CLIENT,
        "fx/a/server/internal/other.ts": barrel("./service"),
      }),
    ).toEqual(["fx/a/server/internal/service.ts:2: acme"]);
  });

  test("a client bound to no const is refused; a test's client is not read", async () => {
    const loose = `import { defineExternalService } from "${BILLING}";\nuse(defineExternalService({}));\n`;
    const r = await run({
      "fx/a/server/internal/x.ts": loose,
      "fx/a/server/internal/x.test.ts": loose,
    });
    expect(r).toHaveLength(1);
    expect(r[0]).toContain("fx/a/server/internal/x.ts:2");
    expect(r[0]).toContain("bound to no const");
  });
});
