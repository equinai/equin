/**
 * The seam between a service's client and the egress audit: a client runs its
 * request inside `inServiceScope(serviceId, send)`, so the audit (installed by
 * this plugin's `machine/` half on the desktop, where it wraps
 * `globalThis.fetch`) can tell a call made through the client from one that
 * reaches a paid host around it.
 *
 * Portable server code has no AsyncLocalStorage, so the scope is a no-op
 * until the machine half installs its ALS-backed one at boot.
 */
export interface ServiceScope {
  run<T>(service: string, fn: () => T): T;
}

let scope: ServiceScope = { run: (_service, fn) => fn() };

/** Run `fn` (a client's request) as a call of `service`. */
export function inServiceScope<T>(service: string, fn: () => T): T {
  return scope.run(service, fn);
}

/** The egress audit installs its scope (once, at boot). */
export function installServiceScope(next: ServiceScope): void {
  scope = next;
}
