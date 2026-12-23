/**
 * Tests for `browser-floor/no-api-above-floor`: virtual files under an
 * inferred project (DOM + ES2023 lib, `@types/node`), named under a browser-
 * built folder (`web/`, `core/`) or a server one (out of scope).
 */

import { setDefaultTimeout } from "bun:test";
import { createTypedRuleTester } from "@plugins/framework/plugins/tooling/plugins/lint/core/testing";
import rule from "./no-api-above-floor";

// The first case pays for building the inferred program.
setDefaultTimeout(60_000);

// The plugin dir, so a case sits in a plugin's `web/` / `core/` / `server/`
// folder exactly as a real file does.
const LINT_DIR = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const WEB_CASE = "web/case.ts";
const CORE_CASE = "core/case.ts";
const SERVER_CASE = "server/case.ts";

const at = (file: string) => `${LINT_DIR}/${file}`;
const valid = (code: string, file = WEB_CASE) => ({ filename: at(file), code });
type MessageId = "aboveFloor" | "regexpAboveFloor" | "regexpInvalid";
const invalid = (
  code: string,
  count = 1,
  file = WEB_CASE,
  messageId: MessageId = "aboveFloor",
) => ({
  filename: at(file),
  code,
  errors: Array.from({ length: count }, () => ({ messageId })),
});
const invalidRegexp = (code: string, count = 1) =>
  invalid(code, count, WEB_CASE, "regexpAboveFloor");

const ruleTester = createTypedRuleTester({
  dir: LINT_DIR,
  cases: [WEB_CASE, CORE_CASE, SERVER_CASE],
});

ruleTester.run("no-api-above-floor", rule, {
  valid: [
    // Built-ins the floor has.
    valid(`const u = new URL("https://a.b"); u.hostname;`),
    valid(`[1, 2].at(-1); [1, 2].findLast((x) => x > 1); structuredClone({});`),
    valid(`Object.hasOwn({}, "a"); [3, 1].toSorted();`), // Firefox 115, Safari 16,
    // A feature test is not a use, and a use behind one is safe.
    valid(`if (typeof URL.canParse === "function") {}`),
    valid(`if (typeof URL.canParse === "function") URL.canParse("x");`),
    valid(
      `export const ok = typeof URLPattern === "undefined" ? null : new URLPattern({});`,
    ),
    valid(
      `export const ok = "startViewTransition" in document && document.startViewTransition(() => {});`,
    ),
    valid(
      `export function f() { if (typeof document.startViewTransition !== "function") return; document.startViewTransition(() => {}); }`,
    ),
    valid(`document.startViewTransition?.(() => {});`),
    // KeyboardEvent.repeat: partial before Chrome 137, complete after — shipped all along.
    valid(`export const r = (e: KeyboardEvent) => e.repeat;`),
    // One name, two members: the instance's json() is old, the static newer.
    valid(`export const j = (r: Response) => r.json();`),
    // Body.body: only Request's is newer (no Firefox), Response's is old.
    valid(`export const b = (r: Response) => r.body;`),
    valid(`export const b = <T extends Response>(r?: T) => r?.body;`),
    // A mixin's member behind a feature test.
    valid(
      `export const f = (p: Element, n: Node) => { if ("moveBefore" in p) p.moveBefore(n, null); };`,
    ),
    // An override in the app's own class is the app's own.
    valid(
      `export class R extends Response { override bytes() { return super.arrayBuffer().then((b) => new Uint8Array(b)); } } new R().bytes();`,
    ),
    // A member of the same name on the app's own type.
    valid(
      `const o = { canParse: (s: string) => s.length > 0 }; o.canParse("x");`,
    ),
    // A local shadowing a newer global.
    valid(`export {}; const URLPattern = class {}; new URLPattern();`),
    // Server code runs on Bun, not in a visitor's browser — unless a browser
    // host's worker loads it (the browser-floor:worker-closure check says so).
    valid(`URL.canParse("x");`, SERVER_CASE),
    // Regex flags and syntax the floor has: lookbehind (Safari 16.4), named
    // groups, Unicode property escapes, `\u{…}`, `s` / `d` / `y`.
    valid(
      `export const r = /(?<=a)(?<name>b)\\k<name>\\p{L}\\u{1F600}/dgimsuy;`,
    ),
    valid(`export const r = new RegExp("(?<!a)\\\\p{L}", "u");`),
    // Computed flags are out of reach.
    valid(`export const r = (f: string) => new RegExp("\\\\p{RGI_Emoji}", f);`),
    // A flag behind a feature test of its RegExp member.
    valid(
      `export const r = "unicodeSets" in RegExp.prototype ? new RegExp("\\\\p{RGI_Emoji}", "v") : /x/u;`,
    ),
    valid(`export const r = /[\\p{L}--a]/v;`, SERVER_CASE),
  ],
  invalid: [
    // The 2026-11-19 crash: Safari 17.
    invalid(`URL.canParse("x");`),
    invalid(
      `export const ok = (raw: string) => URL.canParse(raw, "https://a.b");`,
      1,
      CORE_CASE,
    ),
    // A guard on something else guards nothing.
    invalid(`if (typeof fetch === "function") URL.canParse("x");`),
    // A newer method of an old interface, reached through a page global.
    invalid(`document.startViewTransition(() => {});`),
    // A newer global constructor.
    invalid(`new URLPattern({ pathname: "/a" });`),
    // A newer DOM member on an old interface.
    invalid(`document.body.checkVisibility();`),
    // A newer member of a namespace built-in: Intl.Segmenter (Firefox 125).
    invalid(`export const s = new Intl.Segmenter();`),
    // Declared on a mixin the data does not know (ParentNode, Body,
    // CanvasState, CanvasTextDrawingStyles, PopoverTargetAttributes,
    // NavigatorBadge), filed under the interface that has it.
    invalid(`document.body.moveBefore(document.head, null);`),
    invalid(`export const b = (r: Response) => r.bytes();`),
    invalid(`export const b = (r: Request) => r.body;`),
    invalid(
      `export const c = (g: CanvasRenderingContext2D) => { g.reset(); g.letterSpacing = "1px"; };`,
      2,
    ),
    invalid(
      `export const p = (b: HTMLButtonElement) => b.popoverTargetElement;`,
    ),
    invalid(`navigator.setAppBadge(1);`),
    // The same through a subclass, a type parameter, an optional receiver.
    invalid(
      `export class E extends HTMLElement { f(n: Node) { this.moveBefore(n, null); } }`,
    ),
    invalid(
      `export const m = <T extends HTMLElement>(e: T, n: Node) => e.moveBefore(n, null);`,
    ),
    invalid(
      `export const m = (n: Node, e?: HTMLElement) => e?.moveBefore(n, null);`,
    ),
    // One member of a union lacking it is enough.
    invalid(`export const b = (r: Request | Response) => r.body;`),
    // A receiver typed as the mixin, or derived from an interface, may be any
    // interface that has the member.
    invalid(
      `export const m = (p: ParentNode, n: Node) => p.moveBefore(n, null);`,
    ),
    invalid(
      `export const m = (p: Pick<Element, "moveBefore">, n: Node) => p.moveBefore(n, null);`,
    ),
    // A global reached through the global object.
    invalid(`new globalThis.URLPattern({});`),
    // The 2026-11-19 crash: `v` (Safari 17), in the constructor and as a literal.
    invalidRegexp(`export const r = new RegExp("^\\\\p{RGI_Emoji}$", "v");`),
    invalidRegexp(`export const r = RegExp("a", \`v\`);`),
    // A computed source still has its flags checked.
    invalidRegexp(`export const r = (s: string) => new RegExp(s, "v");`),
    invalidRegexp(`export const r = /^\\p{RGI_Emoji}$/v;`),
    // A literal source is created first, whatever flags the call passes.
    invalidRegexp(`export const r = new RegExp(/a/v, "g");`),
    // A literal source re-flagged by the call: the call is checked too.
    invalidRegexp(`export const r = new RegExp(/a/u, "v");`),
    // Pattern modifiers (Safari 26) and duplicate named groups (Safari 17).
    invalidRegexp(`export const r = /(?i:a)b/;`),
    invalidRegexp(`export const r = /(?<y>\\d+)-x|x-(?<y>\\d+)/;`),
    // A guard on something else guards nothing.
    invalidRegexp(
      `export const r = "hasIndices" in RegExp.prototype ? /a/v : /a/u;`,
    ),
    invalid(
      `export const r = new RegExp("(", "");`,
      1,
      WEB_CASE,
      "regexpInvalid",
    ),
    // A server file a browser host's worker loads, as the
    // browser-floor:worker-closure check runs the rule on it.
    {
      ...invalid(`URL.canParse("x");`, 1, SERVER_CASE),
      options: [{ shipsToBrowser: true }] as [{ shipsToBrowser?: boolean }],
    },
  ],
});
