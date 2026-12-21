/**
 * Tests for `no-raw-endpoint-call`: a hand-written `/api/…` path or a fetch to
 * an endpoint's `.path` is reported off the page, while web, e2e and test
 * code — and look-alikes — are left alone.
 */

import rule from "./no-raw-endpoint-call";
import { createRuleTester } from "@plugins/framework/plugins/tooling/plugins/lint/core/testing";

const ruleTester = createRuleTester();

const SERVER = "/repo/plugins/foo/server/internal/client.ts";

ruleTester.run("no-raw-endpoint-call", rule, {
  valid: [
    {
      code: `await callEndpoint(secretsSet, {}, { origin, body });`,
      filename: SERVER,
    },
    // Out of scope: the page, e2e scripts, tests.
    { code: `fetch("/api/x/y");`, filename: "/repo/plugins/foo/web/a.ts" },
    { code: `fetch("/api/x/y");`, filename: "/repo/plugins/foo/e2e/a.ts" },
    {
      code: `fetch("/api/x/y");`,
      filename: "/repo/plugins/foo/server/a.test.ts",
    },
    // Look-alikes: a prefix test, a third-party URL, a returned path.
    { code: `p.startsWith("/api/");`, filename: SERVER },
    { code: `fetch("https://example.com/api/v1/users");`, filename: SERVER },
    {
      code: "const f = (id) => `/api/attachments/$" + "{id}`;",
      filename: SERVER,
    },
    { code: `fetch(join(root, file));`, filename: SERVER },
    // A Request's init is not its URL: a multipart body naming a file's
    // `.path` (the discord-target false flag) is left alone, inline or bound.
    {
      code: `await service.fetch(new Request(url, { method, body: form(Bun.file(f.path)) }));`,
      filename: SERVER,
    },
    {
      code: `const req = new Request(webhookUrl, { body: Bun.file(f.path) });\nawait service.fetch(req);`,
      filename: SERVER,
    },
    {
      code: `await fetch(url, { body: Bun.file(f.path) });`,
      filename: SERVER,
    },
    {
      code: `await service.fetch(new globalThis.Request(url, { body: Bun.file(f.path) }));`,
      filename: SERVER,
    },
    // A destructured binding is not the whole object it came from.
    {
      code: `const { u } = { u: webhookUrl, b: f.path };\nawait fetch(u);`,
      filename: SERVER,
    },
  ],
  invalid: [
    {
      code: `post("/api/secrets/set", body);`,
      filename: SERVER,
      errors: [{ messageId: "routePath" }],
    },
    {
      code: `fetch(namespaceUrl(ns, "/api/health"));`,
      filename: "/repo/plugins/foo/cli/run.ts",
      errors: [{ messageId: "routePath" }],
    },
    {
      code: "fetch(`http://localhost:9000/api/auth/token`);",
      filename: "/repo/plugins/foo/machine/a.ts",
      errors: [{ messageId: "routePath" }],
    },
    {
      code: "fetch(`$" + "{origin}$" + "{revertAgentWrites.path}`, init);",
      filename: "/repo/plugins/foo/shared/revert.ts",
      errors: [{ messageId: "endpointFetch" }],
    },
    {
      code: `const url = namespaceUrl(ns, extractPath(run.route));\nawait fetch(url, init);`,
      filename: SERVER,
      errors: [{ messageId: "endpointFetch" }],
    },
    // Through a service client: the Request's URL is still read.
    {
      code:
        "await service.fetch(new Request(`$" +
        "{origin}$" +
        "{run.path}`, init));",
      filename: SERVER,
      errors: [{ messageId: "endpointFetch" }],
    },
    {
      code: `const url = origin + extractPath(run.route);\nconst req = new Request(url, { method: "POST" });\nawait fetch(req);`,
      filename: SERVER,
      errors: [{ messageId: "endpointFetch" }],
    },
    {
      code: "fetchWithRetry(`$" + "{origin}$" + "{run.path}` as string, init);",
      filename: SERVER,
      errors: [{ messageId: "endpointFetch" }],
    },
    {
      code:
        "const u = `$" +
        "{origin}$" +
        "{run.path}`;\nawait fetch(u as string);",
      filename: SERVER,
      errors: [{ messageId: "endpointFetch" }],
    },
    {
      code: "const u = `$" + "{origin}$" + "{run.path}`;\nawait fetch(u!);",
      filename: SERVER,
      errors: [{ messageId: "endpointFetch" }],
    },
    {
      code:
        "const r1 = new Request(`$" +
        "{origin}$" +
        "{run.path}`);\nawait fetch(new Request(r1, init));",
      filename: SERVER,
      errors: [{ messageId: "endpointFetch" }],
    },
    {
      code:
        "await service.fetch(new globalThis.Request(`$" +
        "{origin}$" +
        "{run.path}`, init));",
      filename: SERVER,
      errors: [{ messageId: "endpointFetch" }],
    },
    {
      code: "const u = origin + run.path;\nawait fetch(new URL(u));",
      filename: SERVER,
      errors: [{ messageId: "endpointFetch" }],
    },
    {
      code: "await fetch(new URL(query, origin + extractPath(run.route)));",
      filename: SERVER,
      errors: [{ messageId: "endpointFetch" }],
    },
  ],
});
