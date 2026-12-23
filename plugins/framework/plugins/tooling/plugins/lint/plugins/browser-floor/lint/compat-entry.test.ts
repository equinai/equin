/**
 * Every member TypeScript's lib declares that the compat data could call newer
 * than the floor is found in the data. A member the resolver cannot map is one
 * the rule passes in silence, so a TypeScript or compat-data upgrade that
 * moves members where it no longer finds them fails here.
 */

import { expect, setDefaultTimeout, test } from "bun:test";
import ts from "typescript";
import { aboveFloorTable } from "./above-floor";
import { compatResolver } from "./compat-entry";

// Builds a program of TypeScript's lib.
setDefaultTimeout(60_000);

const ROOT = "/case.ts";
const options: ts.CompilerOptions = {
  target: ts.ScriptTarget.ESNext,
  lib: ["lib.esnext.d.ts", "lib.dom.d.ts"],
  types: [],
  noEmit: true,
};
const host = ts.createCompilerHost(options, true);
const readLib = host.getSourceFile.bind(host);
host.getSourceFile = (path, language) =>
  path === ROOT
    ? ts.createSourceFile(path, "export {};", language, true)
    : readLib(path, language);
const program = ts.createProgram([ROOT], options, host);
const checker = program.getTypeChecker();
const table = aboveFloorTable();
const resolver = compatResolver(program, table);
const lib = program
  .getSourceFiles()
  .find((f) => f.fileName.endsWith("/lib.dom.d.ts"))!;

/** The lib's interfaces that exist at run time: each has a constructor or a namespace object of its name. */
const interfaces = checker
  .getSymbolsInScope(lib, ts.SymbolFlags.Interface | ts.SymbolFlags.Class)
  .filter((s) => (s.flags & ts.SymbolFlags.Value) !== 0);

test("the lib's interfaces are seen", () => {
  expect(interfaces.length).toBeGreaterThan(500);
});

/**
 * An element's inline style: its members are CSS properties, which the data
 * files under `css.properties`. The rule leaves them out — an older browser
 * ignores a property it does not know.
 */
const CSS_PROPERTIES = ["CSSStyleDeclaration", "CSSStyleProperties"];

test("every possibly-newer member of a run-time interface maps to the compat data", () => {
  const unmapped: string[] = [];
  for (const symbol of interfaces) {
    if (CSS_PROPERTIES.includes(symbol.name)) continue;
    const sides: [string, ts.Type][] = [
      [`${symbol.name}.prototype`, checker.getDeclaredTypeOfSymbol(symbol)],
      [symbol.name, checker.getTypeOfSymbolAtLocation(symbol, lib)],
    ];
    for (const [side, type] of sides)
      for (const member of type.getProperties())
        if (
          table.newerNames.has(member.name) &&
          resolver.entryOf(member.name, member, () => type) === "unmapped"
        )
          unmapped.push(`${side}.${member.name}`);
  }
  expect(unmapped).toEqual([]);
});
