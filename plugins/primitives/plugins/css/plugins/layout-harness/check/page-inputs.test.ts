import { expect, test } from "bun:test";
import { staticSpecifiers } from "./page-imports.scan";
import { HARNESS_ROOT, PageInputError, pageInputsWith } from "./page-inputs";

const H = HARNESS_ROOT;

function fakeRepo(files: Record<string, string>) {
  const paths = Object.keys(files).sort();
  return {
    has: (p: string) => p in files,
    blobOf: (p: string) => {
      if (!(p in files)) throw new Error(`not in the set: ${p}`);
      return `blob:${files[p]}`;
    },
    under: (dir: string) => paths.filter((p) => p.startsWith(`${dir}/`)),
    glob: (_pattern: string) => paths.filter((p) => p.includes("/exhibits/")),
  };
}

/** The scan over `files`' text, with the files it was asked about. */
function scanOf(files: Record<string, string>, asked: string[][] = []) {
  return async (rels: readonly string[]) => {
    asked.push([...rels]);
    return rels.map((rel) => staticSpecifiers(files[rel]!, rel));
  };
}

function pageInputs(files: Record<string, string>) {
  return pageInputsWith(fakeRepo(files), scanOf(files));
}

const FILES: Record<string, string> = {
  "bun.lock": "lock",
  [`${H}/web/internal/entry.tsx`]: `import { Text } from "@plugins/primitives/plugins/css/plugins/text/web"; import "@plugins/primitives/plugins/css/plugins/ui-kit/web/theme/app.css"; Text;`,
  [`${H}/check/index.ts`]: `import { spawn } from "@plugins/infra/plugins/spawn/core"; spawn;`,
  "plugins/infra/plugins/spawn/core/index.ts": "export const spawn = 1;",
  "plugins/primitives/plugins/css/plugins/text/web/index.ts": `import { a } from "./internal/a"; export const Text = a;`,
  "plugins/primitives/plugins/css/plugins/text/web/internal/a.ts":
    "export const a = 1;",
  "plugins/primitives/plugins/css/plugins/ui-kit/web/theme/app.css": `@import "tailwindcss"; @import "./tokens.css";`,
  "plugins/primitives/plugins/css/plugins/ui-kit/web/theme/tokens.css":
    ":root{}",
  "plugins/hints/exhibits/index.ts": `import { appExhibit } from "@plugins/primitives/plugins/css/plugins/text/web"; export default appExhibit({ load: () => import("../web/big") });`,
  "plugins/hints/web/big.ts": "export default 1;",
  "plugins/hints/web/unrelated.ts": "export default 2;",
};

test("the closure: static imports, stylesheets, exhibits barrels — not an app exhibit's load(), not the check's own imports", async () => {
  const { files } = await pageInputs(FILES);
  expect(files).toEqual(
    [
      "bun.lock",
      `${H}/check/index.ts`,
      `${H}/web/internal/entry.tsx`,
      "plugins/hints/exhibits/index.ts",
      "plugins/primitives/plugins/css/plugins/text/web/index.ts",
      "plugins/primitives/plugins/css/plugins/text/web/internal/a.ts",
      "plugins/primitives/plugins/css/plugins/ui-kit/web/theme/app.css",
      "plugins/primitives/plugins/css/plugins/ui-kit/web/theme/tokens.css",
    ].sort(),
  );
});

test("an import it cannot place fails the key", async () => {
  const files = {
    ...FILES,
    "plugins/primitives/plugins/css/plugins/text/web/internal/a.ts": `import "./gone"; export const a = 1;`,
  };
  await expect(pageInputs(files)).rejects.toThrow(PageInputError);
});

test("each file is keyed by its blob; the check's own files and non-code files are not scanned", async () => {
  const asked: string[][] = [];
  const { files, blobs } = await pageInputsWith(
    fakeRepo(FILES),
    scanOf(FILES, asked),
  );
  expect(blobs).toEqual(files.map((f) => `blob:${FILES[f]}`));
  const scanned = asked.flat();
  expect(scanned).not.toContain(`${H}/check/index.ts`);
  expect(scanned).not.toContain("bun.lock");
  expect(new Set(scanned).size).toBe(scanned.length);
});
