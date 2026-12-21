import { HttpError } from "@plugins/infra/plugins/endpoints/server";
import { MAIN_WRITE_GRANT_HEADER } from "@plugins/infra/plugins/endpoints/core";
import { writeCallerOf } from "@plugins/framework/plugins/principal/core";
import { originOf } from "@plugins/infra/plugins/request-origin/core";

/**
 * Refuse anything but the user's own browser: what changes who may change
 * main (approving, denying, the approvers, the switch, a permission's level) is never a tool's — not
 * even one holding an open window, which would otherwise approve its own next
 * one. On every backend, not only main's: the gate's own check runs on main
 * alone. A tool deliberately faking `Sec-Fetch-Site` passes here as at the
 * gate; a passkey's signature is what it cannot fake.
 */
export function requireUserBrowser(req: Request): void {
  if (
    writeCallerOf(req) !== "browser" ||
    originOf(req).kind === "agent" ||
    req.headers.has(MAIN_WRITE_GRANT_HEADER)
  ) {
    throw new HttpError(
      403,
      "Only the user's own browser answers an agent's request for a permission.",
    );
  }
}
