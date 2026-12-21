import { catalogueEntries } from "../../core";
import { hostMatches } from "../../server/internal/egress-scope";

/**
 * The hosts a backend module may call: every `http` service's `hosts` (exact
 * or `*.domain`) and every service's `consoleUrl` host (a link, never a call).
 * A `download` service's hosts are left out: only the dependency installer's
 * curl reaches them, so a backend `fetch` to one is undeclared — as the
 * egress audit, which watches `http` services, files it at run time.
 */
export function catalogueHosts(generated: string): string[] {
  return catalogueEntries(generated).flatMap((e) => [
    ...(e.transport === "http" ? e.hosts : []),
    new URL(e.consoleUrl).hostname,
  ]);
}

/** Hosts that are never a third party: this machine, reserved example and test names. */
function isNeverThirdParty(host: string): boolean {
  return (
    host === "localhost" ||
    /\.(localhost|local|internal|test|example|invalid)$/.test(host) ||
    /(^|\.)example\.(com|org|net)$/.test(host) ||
    /^\d{1,3}(\.\d{1,3}){3}$/.test(host)
  );
}

/** The hosts a line's `http(s)://` literals name that `known` does not account for. */
export function undeclaredHosts(
  line: string,
  known: readonly string[],
): string[] {
  const out: string[] = [];
  for (const m of line.matchAll(
    /https?:\/\/([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g,
  )) {
    const host = m[1]!.toLowerCase();
    if (isNeverThirdParty(host) || hostMatches(known, host)) continue;
    if (!out.includes(host)) out.push(host);
  }
  return out;
}
