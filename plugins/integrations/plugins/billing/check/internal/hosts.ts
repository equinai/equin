import { catalogueEntries, hostMatches } from "../../core";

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

/** Every host a declared service names, whoever may call it (its client, a page, the installer): none is content. */
export function clientHosts(generated: string): string[] {
  return catalogueEntries(generated).flatMap((e) => e.hosts);
}

/** The hosts a line's `http(s)://` literals name. */
function literalHosts(line: string): string[] {
  const out: string[] = [];
  for (const m of line.matchAll(
    /https?:\/\/([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g,
  )) {
    const host = m[1]!.toLowerCase();
    if (!out.includes(host)) out.push(host);
  }
  return out;
}

/** The hosts a line's `http(s)://` literals name that `known` does not account for. */
export function undeclaredHosts(
  line: string,
  known: readonly string[],
): string[] {
  return literalHosts(line).filter(
    (host) => !isNeverThirdParty(host) && !hostMatches(known, host),
  );
}

/** The hosts a line's `http(s)://` literals name that belong to a service's client. */
export function serviceHosts(
  line: string,
  clients: readonly string[],
): string[] {
  return literalHosts(line).filter((host) => hostMatches(clients, host));
}
