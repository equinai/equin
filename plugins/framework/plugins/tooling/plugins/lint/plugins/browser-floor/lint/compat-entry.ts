/**
 * From a member as TypeScript declares it to its entry in MDN's
 * browser-compat-data. The two file members differently: the data files a
 * member under the concrete interface that has it (`Element.moveBefore`,
 * `Request.bytes`), while TypeScript's lib declares many on a mixin those
 * interfaces extend (`ParentNode`, `Body`) — and moves members between mixins
 * from one release to the next. So the declaring interface's name is never
 * the key: the RECEIVER's type is walked up its heritage, nearest first, and
 * the first interface the data files the member under answers.
 *
 * No mixin is named anywhere: the heritage is the checker's, the owners are
 * the data's.
 */
import ts from "typescript";
import {
  GLOBAL_SCOPES,
  type AboveFloor,
  type AboveFloorTable,
} from "./above-floor";

/** Owners whose members the compat data files under another owner's name. */
const TYPED_ARRAYS = new Set([
  "Int8Array",
  "Uint8Array",
  "Uint8ClampedArray",
  "Int16Array",
  "Uint16Array",
  "Int32Array",
  "Uint32Array",
  "Float16Array",
  "Float32Array",
  "Float64Array",
  "BigInt64Array",
  "BigUint64Array",
]);

/**
 * The compat-data owners a TypeScript type name stands for: `ReadonlyArray` →
 * `Array`, a typed array → itself and `TypedArray`.
 */
function ownerNames(typeName: string): string[] {
  const name = /^Readonly(Array|Set|Map)$/.test(typeName)
    ? typeName.slice("Readonly".length)
    : typeName;
  return TYPED_ARRAYS.has(name) ? [name, "TypedArray"] : [name];
}

/** Whether a declaration is a global ambient one a package's types declare. */
export function isAmbientGlobal(node: ts.Node): boolean {
  const sf = node.getSourceFile();
  if (!sf.isDeclarationFile || !sf.fileName.includes("/node_modules/"))
    return false;
  for (let n: ts.Node = node; ; n = n.parent) {
    const parent = n.parent as ts.Node | undefined;
    if (parent === undefined) return false;
    if (ts.isSourceFile(parent)) return !ts.isExternalModule(parent);
    if (
      ts.isModuleBlock(parent) &&
      ts.isModuleDeclaration(parent.parent) &&
      parent.parent.name.getText() === "global"
    )
      return true;
  }
}

/** Where a member declaration sits. */
type Place =
  /** A page or worker global itself, reached as a member: `window.fetch`. */
  | { kind: "global" }
  /** A member of the constructor or namespace object `owner`: `URL.canParse`, `Intl.Segmenter`. */
  | { kind: "static"; owner: string }
  /** A member of the instances of the interface or class `owner`. */
  | { kind: "instance"; owner: string };

function placeOf(decl: ts.Declaration): Place | undefined {
  const parent = decl.parent as ts.Node | undefined;
  if (parent === undefined) return undefined;
  if (ts.isInterfaceDeclaration(parent) || ts.isClassDeclaration(parent)) {
    const name = parent.name?.text;
    if (name === undefined) return undefined;
    const constructed = /^(.+)Constructor$/.exec(name)?.[1];
    return constructed === undefined
      ? { kind: "instance", owner: name }
      : { kind: "static", owner: constructed };
  }
  // `declare var URL: { canParse(…): … }`
  if (
    ts.isTypeLiteralNode(parent) &&
    ts.isVariableDeclaration(parent.parent) &&
    ts.isIdentifier(parent.parent.name)
  )
    return { kind: "static", owner: parent.parent.name.text };
  // `var x` / `function x` in a namespace's block, or global.
  const block =
    ts.isVariableDeclarationList(parent) &&
    ts.isVariableStatement(parent.parent)
      ? parent.parent.parent
      : parent;
  if (ts.isSourceFile(block)) return { kind: "global" };
  if (!ts.isModuleBlock(block)) return undefined;
  const { name } = block.parent;
  if (!ts.isIdentifier(name)) return undefined;
  return name.text === "global"
    ? { kind: "global" }
    : { kind: "static", owner: name.text };
}

/**
 * What the data says of a member: newer than the floor, within it (`"floor"`),
 * or `"unmapped"` — it files the member under no interface that can have it.
 */
export type CompatAnswer = AboveFloor | "floor" | "unmapped";

export interface CompatResolver {
  /**
   * The entry of the member `symbol` of `receiver`; undefined when no global
   * built-in declares it (the app's own type, a package's).
   */
  entryOf(
    name: string,
    symbol: ts.Symbol,
    receiver: () => ts.Type,
  ): CompatAnswer | undefined;
}

export function compatResolver(
  program: ts.Program,
  table: AboveFloorTable,
): CompatResolver {
  const checker = program.getTypeChecker();
  const lineages = new Map<ts.Symbol, readonly string[]>();
  let globalTypes: Map<string, ts.Symbol> | undefined;

  /**
   * The global types a value of the class or interface `symbol` is, nearest
   * first: itself, then what it extends, level by level.
   */
  const lineage = (symbol: ts.Symbol): readonly string[] => {
    const known = lineages.get(symbol);
    if (known !== undefined) return known;
    const names: string[] = [];
    const seen = new Set([symbol]);
    for (const s of seen) {
      if (s.declarations?.some(isAmbientGlobal) === true) names.push(s.name);
      const declared = checker.getDeclaredTypeOfSymbol(s);
      if (!declared.isClassOrInterface()) continue;
      // A base may be an intersection (`class extends Mixin(HTMLElement)`).
      for (const base of checker.getBaseTypes(declared))
        for (const next of typeSymbols(base)) seen.add(next);
    }
    lineages.set(symbol, names);
    return names;
  };

  const typeLineage = (type: ts.Type): string[] =>
    typeSymbols(type).flatMap(lineage);

  /** The first of `types` the data files the member under. */
  const instanceEntry = (
    types: readonly string[],
    name: string,
  ): AboveFloor | "floor" | undefined => {
    for (const type of types) {
      for (const owner of ownerNames(type)) {
        const entry = table.instanceMember(owner, name);
        if (entry !== undefined) return entry;
      }
      // A global the data files on its own (`api.structuredClone`), not under
      // the scope object it is reached through.
      if (GLOBAL_SCOPES.has(type)) {
        const entry = table.global(name);
        if (entry !== undefined) return entry;
      }
    }
    return undefined;
  };

  /**
   * The answer for a receiver that names no concrete interface — typed as the
   * mixin itself (`root: ParentNode`), or derived from one (`Pick<Element, …>`):
   * it may be any interface extending the declaring one, so one that lacks the
   * member is enough.
   */
  const implementersEntry = (
    declaring: string,
    name: string,
  ): AboveFloor | "floor" | undefined => {
    globalTypes ??= globalTypesOf(program);
    let answer: "floor" | undefined;
    for (const owner of [...table.ownersOf(name), ...GLOBAL_SCOPES]) {
      const symbol = globalTypes.get(owner);
      if (symbol === undefined || !lineage(symbol).includes(declaring))
        continue;
      const entry = instanceEntry([owner], name);
      if (entry === "floor") answer = entry;
      else if (entry !== undefined) return entry;
    }
    return answer;
  };

  return {
    entryOf(name, symbol, receiver) {
      let answer: "floor" | "unmapped" | undefined;
      for (const decl of symbol.declarations ?? []) {
        const place = placeOf(decl);
        if (place === undefined || !isAmbientGlobal(decl)) continue;
        const entries: (AboveFloor | "floor" | undefined)[] = [];
        if (place.kind === "global") entries.push(table.global(name));
        else if (place.kind === "static")
          for (const owner of ownerNames(place.owner))
            entries.push(table.staticMember(owner, name));
        else {
          const { owner } = place;
          const lineagesOf = unionParts(receiver())
            // Each part's own constraint: `T | undefined` is no type parameter.
            .flatMap((part) => unionParts(checker.getApparentType(part)))
            .map(typeLineage)
            .filter((types) => types.includes(owner));
          // A derived receiver (`Pick<Element, …>`) descends from nothing.
          if (lineagesOf.length === 0) lineagesOf.push([owner]);
          for (const types of lineagesOf)
            entries.push(
              instanceEntry(types, name) ?? implementersEntry(owner, name),
            );
        }
        for (const entry of entries)
          if (entry !== undefined && entry !== "floor") return entry;
        if (entries.includes("floor")) answer = "floor";
        else answer ??= "unmapped";
      }
      return answer;
    },
  };
}

/** Every global interface and class, by name. */
function globalTypesOf(program: ts.Program): Map<string, ts.Symbol> {
  // Seen from a script (a file that is no module), only globals are in scope.
  const script = program
    .getSourceFiles()
    .find((f) => f.isDeclarationFile && !ts.isExternalModule(f));
  if (script === undefined)
    throw new Error("browser-floor: the program holds no global declarations");
  return new Map(
    program
      .getTypeChecker()
      .getSymbolsInScope(
        script,
        ts.SymbolFlags.Interface | ts.SymbolFlags.Class,
      )
      .map((s) => [s.name, s]),
  );
}

/** The types a value of `type` may be. */
function unionParts(type: ts.Type): readonly ts.Type[] {
  return type.isUnion() ? type.types.flatMap(unionParts) : [type];
}

/** The symbols of the types a value of `type` is at once: its own, or an intersection's. */
function typeSymbols(type: ts.Type): ts.Symbol[] {
  if (type.isIntersection()) return type.types.flatMap(typeSymbols);
  const symbol = type.getSymbol();
  return symbol === undefined ? [] : [symbol];
}
