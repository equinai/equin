import { join } from "node:path";
import type { Check } from "@plugins/framework/plugins/tooling/core";
import { grepCode } from "@plugins/framework/plugins/tooling/plugins/checks/core";
import { getWorktreeRoot } from "@plugins/infra/plugins/spawn/core";
import { readFile } from "@plugins/packages/plugins/timed-fs/core";
import { judgeExternalService } from "./internal/auth-services";
import { catalogueEntries, LIST_ENTRIES_FILE } from "../core";
import { catalogueHosts, undeclaredHosts } from "./internal/hosts";

const RULE = "billing:no-undeclared-host";

/** A backend module: what can call out (the browser's raw fetch is banned by its own lint). */
const BACKEND = /^plugins\/(.+\/)?(server|machine|central)\//;
/** Tests and generated code call nothing in production. */
const NOT_SHIPPED = /(\.test\.ts|\.generated\.ts)$|\/__tests__\//;

// A convenience, not the guarantee. The guarantee is the egress audit
// (billing/machine): it refuses, at the call, every desktop-backend fetch to a host
// no service declares or to a paid host around its client, whatever spelled
// the URL. This scan only names a literal host before it ships, so the
// declaration is written with the code rather than after a refused call. It
// is permissive by design and is not tightened (task-1796948357-bkoda6): a
// service's consoleUrl host counts as declared (links), exemptions cover
// whole files, and a URL built at run time slips past it. Central's own
// process is outside the audit (it has no catalogue): there this scan is the
// only guard, a known gap.
// Compensates for: global fetch is reachable from every module and cannot be
// removed (task-1796948352-yhj62w).
const noUndeclaredHost: Check = {
  id: RULE,
  description:
    "Every https:// host a backend module (server/, machine/, central/) names is a host of a service in the external-service catalogue (integrations/billing), or a link of one (its consoleUrl) — so equin cannot call a third party, paid or free, that no declaration accounts for",
  exemptable: {
    [RULE]:
      "names a third-party host no external service declares (a link shown to the user, not a call)",
  },
  async run(ctx) {
    const root = await getWorktreeRoot();
    const exempt = await ctx.exempt(RULE);
    const known = catalogueHosts(
      await readFile(join(root, LIST_ENTRIES_FILE), "utf8"),
    );
    const matches = await grepCode({
      root,
      pattern: /https?:\/\/[A-Za-z0-9.-]+/,
      grepArg: "https?://",
      fixed: false,
      maskStrings: false,
      pathspecs: ["*.ts"],
    });
    const offenders = matches
      .filter((m) => BACKEND.test(m.path) && !NOT_SHIPPED.test(m.path))
      .filter((m) => !exempt.skips(m.path))
      .flatMap((m) =>
        undeclaredHosts(m.text, known).map(
          (host) => `${m.path}:${m.line}: ${host}`,
        ),
      )
      .sort();
    if (offenders.length === 0) return { ok: true };
    return {
      ok: false,
      message: `${offenders.length} third-party host(s) no external service declares:\n    ${offenders.join("\n    ")}`,
      hint: [
        'Declare the service where its client lives: `defineExternalService({ id, provider, account, hosts: [<host>], consoleUrl, cost, limits })` (integrations/billing) and list `ExternalService(handle)` in the plugin\'s server contributions — `cost: { meters }` when it costs money, `{ free: "<why it costs nothing>" }` when not, and `limits: { meters }` (its quotas and rate limits) or `{ none: "<why>" }` — then send the calls through the handle\'s `fetch`.',
        `A host that is only a link shown to the user (never fetched) is exempted by the plugin that names it: \`${RULE}\` in its exempt/index.ts, with the reason.`,
        "This check is an early convenience, not the guarantee: the egress audit (integrations/billing machine) refuses any undeclared host at the call in the desktop backend — a URL built at run time, a consoleUrl host or an exempted file included (central's own process it does not see: there this scan is all there is). Compensates for: global fetch is reachable from every module and cannot be removed.",
      ].join("\n"),
    };
  },
};

/** An auth provider's runtime: its descriptor lives in central. */
const AUTH_CENTRAL = /^plugins\/auth\/(.+\/)?central\//;

// Compensates for: central cannot import the server catalogue, so the id is
// a string a typo slips past (task-1796948352-yhj62w).
const authProviderService: Check = {
  id: "billing:auth-provider-service",
  description:
    "Every auth provider descriptor's externalService (plugins/auth/**/central/) is a string literal naming a service in the external-service catalogue (integrations/billing) — so every account a user connects has a billing answer, and a typo in the id is caught at check time rather than shown as an unknown service",
  async run() {
    const root = await getWorktreeRoot();
    const ids = new Set(
      catalogueEntries(
        await readFile(join(root, LIST_ENTRIES_FILE), "utf8"),
      ).map((e) => e.id),
    );
    const matches = await grepCode({
      root,
      pattern: /\bexternalService\s*:/,
      grepArg: "externalService",
      fixed: true,
      maskStrings: false,
      pathspecs: ["plugins/auth/*.ts"],
    });
    const offenders = matches
      .filter((m) => AUTH_CENTRAL.test(m.path) && !NOT_SHIPPED.test(m.path))
      .flatMap((m) => {
        const verdict = judgeExternalService(m.text, ids);
        if (verdict === null || verdict.kind === "ok") return [];
        return [
          verdict.kind === "unknown"
            ? `${m.path}:${m.line}: "${verdict.id}" is no catalogue service`
            : `${m.path}:${m.line}: ${verdict.text} is not a string literal`,
        ];
      })
      .sort();
    if (offenders.length === 0) return { ok: true };
    return {
      ok: false,
      message: `${offenders.length} auth provider(s) name an external service the catalogue does not hold:\n    ${offenders.join("\n    ")}`,
      hint: [
        `Spell the id of a declared service (\`defineExternalService({ id, … })\` / \`declareExternalService\`, listed with \`ExternalService(handle)\` in its plugin's server contributions), as a string literal on the descriptor — or declare the service first. Known: ${[...ids].sort().join(", ")}.`,
        "Compensates for: central cannot import the server catalogue, so the id is a string a typo slips past (task-1796948352-yhj62w).",
      ].join("\n"),
    };
  },
};

export default [noUndeclaredHost, authProviderService] satisfies Check[];
