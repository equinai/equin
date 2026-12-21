import { lintRuleCreator } from "@plugins/framework/plugins/tooling/plugins/lint/core";
import type { TSESTree } from "@typescript-eslint/utils";

/**
 * no-raw-endpoint-call
 *
 * Code that is not a page — a server, central, a machine half, the CLI, a
 * shared or core module — calls one of our endpoints through `callEndpoint`
 * (`@plugins/infra/plugins/endpoints/server`; a `shared/` module composes
 * `sendEndpointRequest` / `readEndpointResponse` from `core`), never by hand. A hand-rolled call
 * (`fetch(url)` + `res.json() as T`) restates the contract's path, method, body
 * and answer, so a contract change breaks it at runtime with nothing to catch
 * it: when `secretsSet` started answering 204, every `setSecret` threw
 * `Unexpected end of JSON input`. Through `callEndpoint` the change is a tsc
 * error at the caller.
 *
 * Flags, in those runtimes:
 *  - a string naming one of our routes (`"/api/…"`, `` `/api/…` ``, or an
 *    absolute `…localhost…/api/…`) passed as a call argument — the path
 *    handed to a fetch wrapper or to `namespaceUrl`;
 *  - a `fetch` / `fetchWithRetry` whose URL is built from an endpoint's
 *    `.path` or `extractPath(…)` — inline, through `const` aliases, or as the
 *    URL of a `new Request(url, init)` (a service client's
 *    `service.fetch(new Request(…))`) or a `new URL(url, base)`. Only the
 *    URL's own text is read, never the request's `init`.
 *
 * Syntactic, so evadable by indirection — the rule closes the obvious spelling.
 * Web code has its own rule (`no-raw-web-fetch`); e2e scripts drive the deployed
 * app with `agentFetch`. A genuine exception (a reply read across code
 * generations, a process that must not load zod) is an inline disable with the
 * reason.
 */

const createRule = lintRuleCreator(import.meta.url);

/** The runtime folders in scope: everything that runs off the page. */
const IN_SCOPE =
  /\/(server|central|machine|cli|shared|core|bin|provision|prewarm)\//;
/** Excluded even under an in-scope folder: the page, e2e and test code. */
const OUT_OF_SCOPE =
  /\/(web|e2e|__tests__|testing)\/|\.test\.tsx?$|\.spec\.tsx?$/;

/** A route of ours: `/api/<segment>…`, relative or on a local origin. */
const ROUTE_TEXT = /^\/api\/[\w-]|^https?:\/\/[^/]*localhost[^/]*\/api\/[\w-]/;

const FETCH_NAMES = new Set(["fetch", "fetchWithRetry"]);

/** An endpoint-derived path in source text: `<endpoint>.path` or `extractPath(…)`. */
const ENDPOINT_PATH_TEXT = /\.path\b|\bextractPath\(/;

function stringHead(node: TSESTree.Node): string | null {
  if (node.type === "Literal" && typeof node.value === "string") {
    return node.value;
  }
  if (node.type === "TemplateLiteral")
    return node.quasis[0]?.value.cooked ?? "";
  return null;
}

function calleeName(node: TSESTree.CallExpression): string | null {
  const callee = node.callee;
  if (callee.type === "Identifier") return callee.name;
  if (
    callee.type === "MemberExpression" &&
    callee.property.type === "Identifier"
  ) {
    return callee.property.name;
  }
  return null;
}

export default createRule({
  name: "no-raw-endpoint-call",
  meta: {
    type: "problem",
    docs: {
      description:
        "Off the page, call our endpoints through callEndpoint (endpoints/server), " +
        "never a hand-rolled fetch — so a contract change is a tsc error at the caller.",
    },
    schema: [],
    messages: {
      routePath:
        "A hand-written path to one of our endpoints. Call it with " +
        "callEndpoint(endpoint, params, { origin, body?, query? }) from " +
        "@plugins/infra/plugins/endpoints/server: the path, method, body and " +
        "decoded answer then come from the endpoint's contract, so a contract " +
        "change fails tsc here instead of a runtime parse.",
      endpointFetch:
        "A raw {{name}}() to an endpoint's path. Use callEndpoint(endpoint, " +
        "params, { origin, … }) from @plugins/infra/plugins/endpoints/server, " +
        "which also decodes the reply through the endpoint's response schema.",
    },
  },
  defaultOptions: [],
  create(context) {
    const file = context.filename;
    if (!IN_SCOPE.test(file) || OUT_OF_SCOPE.test(file)) return {};
    const source = context.sourceCode;

    /** Whether `node` constructs the global `name` (`new X` / `new globalThis.X`). */
    function isNewOf(
      node: TSESTree.NewExpression,
      name: "Request" | "URL",
    ): boolean {
      const callee = node.callee;
      if (callee.type === "Identifier") return callee.name === name;
      return (
        callee.type === "MemberExpression" &&
        callee.property.type === "Identifier" &&
        callee.property.name === name
      );
    }

    /**
     * The source text a fetch's URL is built from, read structurally — only
     * the URL's own parts, never a sibling's:
     *  - `new Request(url, init)` → its `url` (a multipart body in `init`
     *    naming a file's `.path` is not a URL);
     *  - `new URL(url, base)` → its `url` and `base`;
     *  - a plain `const` alias (`const u = …`) → its initializer, followed
     *    again; a destructured binding is read as itself, never as the whole
     *    object it came from;
     *  - type assertions (`as`, `!`, `satisfies`) are looked through.
     * Anything else is read as its own text.
     */
    function urlText(arg: TSESTree.Node, depth = 0): string {
      if (depth > 8) return source.getText(arg);
      if (
        arg.type === "TSAsExpression" ||
        arg.type === "TSNonNullExpression" ||
        arg.type === "TSSatisfiesExpression" ||
        arg.type === "TSTypeAssertion"
      ) {
        return urlText(arg.expression, depth + 1);
      }
      if (arg.type === "NewExpression") {
        const parts = isNewOf(arg, "Request")
          ? arg.arguments.slice(0, 1)
          : isNewOf(arg, "URL")
            ? arg.arguments.slice(0, 2)
            : [];
        if (parts.length === 0) return source.getText(arg);
        return parts
          .map((part) =>
            part.type === "SpreadElement"
              ? source.getText(part)
              : urlText(part, depth + 1),
          )
          .join(" ");
      }
      if (arg.type === "Identifier") {
        const variable = source
          .getScope(arg)
          .references.find((r) => r.identifier === arg)?.resolved;
        const def = variable?.defs[0];
        if (
          def?.type === "Variable" &&
          def.parent.kind === "const" &&
          def.node.id.type === "Identifier" &&
          def.node.init
        ) {
          return urlText(def.node.init, depth + 1);
        }
      }
      return source.getText(arg);
    }

    return {
      CallExpression(node: TSESTree.CallExpression) {
        for (const arg of node.arguments) {
          const head = stringHead(arg);
          if (head !== null && ROUTE_TEXT.test(head)) {
            context.report({ node: arg, messageId: "routePath" });
          }
        }
        const name = calleeName(node);
        const url = node.arguments[0];
        if (!name || !FETCH_NAMES.has(name) || !url) return;
        if (
          url.type !== "SpreadElement" &&
          ENDPOINT_PATH_TEXT.test(urlText(url))
        ) {
          context.report({ node, messageId: "endpointFetch", data: { name } });
        }
      },
    };
  },
});
