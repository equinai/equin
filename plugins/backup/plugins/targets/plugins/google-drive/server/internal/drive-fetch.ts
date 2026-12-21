import { googleApisService } from "@plugins/auth/plugins/google/server";

/** How a Drive request is sent: `driveFetch`, or a fake in a test. */
export type DriveFetch = (url: string, init: RequestInit) => Promise<Response>;

/**
 * Every Drive call (folder lookups, retention, the resumable upload's session
 * and chunks) goes through the google-apis client, so it is accounted for in
 * the external-service catalogue, a refusal for rate or quota is recorded,
 * and a call that never reached Google is a `ServiceUnreachable`.
 */
export const driveFetch: DriveFetch = (url, init) =>
  googleApisService.fetch(new Request(url, init));
