/**
 * The built-ins newer than the browser floor, read once per process from MDN's
 * browser-compat-data (`javascript.builtins.*` and `api.*`, two levels deep:
 * an interface or builtin, and its members), and the regular-expression syntax
 * newer than it (`javascript.regular_expressions.*`, two levels deep).
 *
 * A member is newer only under an owner that itself meets the floor: every
 * member of a newer owner is reached through that owner (its constructor, or
 * the newer member returning it), which is reported already.
 */
import { createRequire } from "node:module";
import {
  BROWSER_FLOOR,
  BROWSER_LABEL,
  type FloorBrowser,
} from "./browser-floor";

/** One newer-than-floor built-in. */
export interface AboveFloor {
  /** The compat-data key, `api.URL.canParse_static`. */
  key: string;
  /** The floor browsers lacking it and the version that brings it: `Safari 17, iOS Safari 17`. */
  needs: string;
}

export interface AboveFloorTable {
  /**
   * What the data says of a member of `owner`'s instances (`Element`,
   * `moveBefore`); undefined when it files none by that name there.
   */
  instanceMember(owner: string, name: string): AboveFloor | "floor" | undefined;
  /** The same for a member of the constructor or namespace `owner` itself (`URL`, `canParse`). */
  staticMember(owner: string, name: string): AboveFloor | "floor" | undefined;
  /** Every owner the data files a member `name` under. */
  ownersOf(name: string): readonly string[];
  /**
   * The same for a global: an interface or builtin (`URLPattern`), a global
   * the data files on its own (`structuredClone`), or a page or worker member.
   */
  global(name: string): AboveFloor | "floor" | undefined;
  /** Every member and global name newer than the floor somewhere: the syntactic gate. */
  newerNames: ReadonlySet<string>;
  /**
   * Regular-expression syntax newer than the floor, by its compat-data key
   * under `javascript.regular_expressions` (`modifier`,
   * `named_capturing_group.duplicate_named_capturing_groups`). A flag is a
   * `RegExp` member (`unicodeSets` for `v`).
   */
  regexpSyntax: ReadonlyMap<string, AboveFloor>;
}

interface SupportStatement {
  version_added?: string | boolean | null;
  version_removed?: string | boolean | null;
  flags?: unknown;
  prefix?: string;
  alternative_name?: string;
}

interface CompatNode {
  __compat?: {
    support?: Partial<
      Record<string, SupportStatement | readonly SupportStatement[]>
    >;
    status?: { deprecated?: boolean };
  };
  [key: string]: unknown;
}

function versionParts(v: string): number[] {
  return v.replace(/^≤/, "").split(".").map(Number);
}

function lessThan(a: readonly number[], b: readonly number[]): boolean {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x < y;
  }
  return false;
}

/** A statement's unflagged, unprefixed, own-name shipping range, if it has one. */
function shippedRange(
  s: SupportStatement,
): { added: number[]; removed: number[] | null } | null {
  if (s.flags !== undefined || s.prefix !== undefined) return null;
  if (s.alternative_name !== undefined) return null;
  const added = s.version_added;
  if (typeof added !== "string" || added === "preview") return null;
  const removed = s.version_removed;
  if (removed === true) return null;
  return {
    added: versionParts(added),
    removed:
      typeof removed === "string" && removed !== "preview"
        ? versionParts(removed)
        : null,
  };
}

const FLOOR_BROWSERS = Object.keys(BROWSER_FLOOR) as FloorBrowser[];

/**
 * Whether a browser at version `floor` has the feature, and if not, from which
 * version it does (null: not shipped). A statement whose range ended
 * (`version_removed`) still counts when the floor falls inside it — the data
 * splits one feature into ranges (`KeyboardEvent.repeat`: partial before
 * Chrome 137, complete after). A partial implementation counts as shipped.
 */
function atFloor(
  support: SupportStatement | readonly SupportStatement[] | undefined,
  floor: readonly number[],
): { ok: true } | { ok: false; shipped: number[] | null } {
  if (support === undefined) return { ok: false, shipped: null };
  const statements = Array.isArray(support)
    ? (support as readonly SupportStatement[])
    : [support as SupportStatement];
  let shipped: number[] | null = null;
  for (const statement of statements) {
    const range = shippedRange(statement);
    if (range === null) continue;
    if (
      !lessThan(floor, range.added) &&
      (range.removed === null || lessThan(floor, range.removed))
    )
      return { ok: true };
    if (
      range.removed === null &&
      (shipped === null || lessThan(range.added, shipped))
    )
      shipped = range.added;
  }
  return { ok: false, shipped };
}

/** The floor browsers lacking `node`, in words; null when it meets the floor. */
function missing(node: CompatNode): string | null {
  const support = node.__compat?.support;
  if (support === undefined) return null;
  const lacking: string[] = [];
  for (const browser of FLOOR_BROWSERS) {
    const verdict = atFloor(
      support[browser],
      versionParts(BROWSER_FLOOR[browser]),
    );
    if (verdict.ok) continue;
    lacking.push(
      `${BROWSER_LABEL[browser]} ${verdict.shipped === null ? "(none yet)" : verdict.shipped.join(".")}`,
    );
  }
  return lacking.length === 0 ? null : lacking.join(", ");
}

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

/** Where the global functions of a page and a worker hang in the data. */
export const GLOBAL_SCOPES: ReadonlySet<string> = new Set([
  "Window",
  "WorkerGlobalScope",
]);

function build(data: {
  api: Record<string, CompatNode>;
  javascript: {
    builtins: Record<string, CompatNode>;
    regular_expressions: Record<string, CompatNode>;
  };
}): AboveFloorTable {
  // owner → member as the data spells it (`json`, `json_static`) → its entry,
  // for the names of `newerNames`.
  const members = new Map<string, Map<string, AboveFloor | "floor">>();
  const owners = new Map<string, Set<string>>();
  const globals = new Map<string, AboveFloor | "floor">();
  const newerNames = new Set<string>();
  const roots: [string, Record<string, CompatNode>][] = [
    ["api", data.api],
    ["javascript.builtins", data.javascript.builtins],
  ];
  for (const [prefix, root] of roots) {
    for (const [owner, ownerNode] of Object.entries(root)) {
      if (!IDENTIFIER.test(owner)) continue;
      const ownerNeeds = missing(ownerNode);
      if (
        ownerNeeds !== null &&
        ownerNode.__compat?.status?.deprecated !== true
      ) {
        globals.set(owner, { key: `${prefix}.${owner}`, needs: ownerNeeds });
        newerNames.add(owner);
      } else if (!globals.has(owner)) globals.set(owner, "floor");
      for (const [rawMember, memberNode] of Object.entries(ownerNode)) {
        if (rawMember === "__compat") continue;
        const member = rawMember.replace(/_static$/, "");
        if (!IDENTIFIER.test(member)) continue;
        const node = memberNode as CompatNode;
        if (node.__compat === undefined) continue;
        let own = members.get(owner);
        if (own === undefined) members.set(owner, (own = new Map()));
        // Within the floor, or not this member's to report: a newer owner is.
        const needs =
          ownerNeeds !== null || node.__compat.status?.deprecated === true
            ? null
            : missing(node);
        if (needs === null) {
          own.set(rawMember, "floor");
          continue;
        }
        const entry = { key: `${prefix}.${owner}.${rawMember}`, needs };
        own.set(rawMember, entry);
        newerNames.add(member);
        if (prefix === "api" && GLOBAL_SCOPES.has(owner))
          globals.set(member, entry);
      }
    }
  }
  // Only a name the gate lets through is ever asked about.
  for (const [owner, own] of members)
    for (const rawMember of own.keys()) {
      const member = rawMember.replace(/_static$/, "");
      if (!newerNames.has(member)) {
        own.delete(rawMember);
        continue;
      }
      let of = owners.get(member);
      if (of === undefined) owners.set(member, (of = new Set()));
      of.add(owner);
    }
  const regexpSyntax = new Map<string, AboveFloor>();
  const prefix = "javascript.regular_expressions";
  for (const [feature, node] of Object.entries(
    data.javascript.regular_expressions,
  )) {
    const needs = missing(node);
    if (needs !== null) {
      regexpSyntax.set(feature, { key: `${prefix}.${feature}`, needs });
      continue;
    }
    for (const [sub, subNode] of Object.entries(node)) {
      if (sub === "__compat") continue;
      const subNeeds = missing(subNode as CompatNode);
      if (subNeeds !== null)
        regexpSyntax.set(`${feature}.${sub}`, {
          key: `${prefix}.${feature}.${sub}`,
          needs: subNeeds,
        });
    }
  }
  return {
    instanceMember: (owner, name) => members.get(owner)?.get(name),
    // `javascript.builtins` files a static under its bare name.
    staticMember: (owner, name) =>
      members.get(owner)?.get(`${name}_static`) ??
      members.get(owner)?.get(name),
    ownersOf: (name) => [...(owners.get(name) ?? [])],
    global: (name) => globals.get(name),
    newerNames,
    regexpSyntax,
  };
}

let table: AboveFloorTable | undefined;

/**
 * The table, built on first use. The data is ~20 MB of JSON: it is dropped
 * from the module cache once read, so a lint process keeps only the table
 * (a few thousand entries).
 */
export function aboveFloorTable(): AboveFloorTable {
  if (table !== undefined) return table;
  const require = createRequire(import.meta.url);
  // Literal specifiers: the type-check lint cache keys this rule's group on
  // the npm packages its files load, read from them by name.
  table = build(
    require("@mdn/browser-compat-data") as Parameters<typeof build>[0],
  );
  delete require.cache[require.resolve("@mdn/browser-compat-data")];
  return table;
}
