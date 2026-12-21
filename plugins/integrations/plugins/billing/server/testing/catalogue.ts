import {
  clearListEntries,
  installListEntries,
} from "@plugins/framework/plugins/server-core/core/testing";
import type { AnyExternalService } from "../../core";

/**
 * Install `services` as the process's external-service catalogue, for a suite
 * that sends through a real client with no boot (a stubbed global `fetch`
 * behind it): a client refuses to call outside the catalogue, and a headless
 * test installs no list entries. Returns the undo (clears every data list:
 * a headless test process has no others).
 */
export function installServiceCatalogue(
  services: readonly AnyExternalService[],
): () => void {
  const node = (s: AnyExternalService) => `test/${s.entry.id}`;
  installListEntries(
    {
      "external-services": services.map((s) => ({
        node: node(s),
        entry: s.entry,
      })),
    },
    new Map(services.map((s) => [node(s), node(s)])),
  );
  return clearListEntries;
}
