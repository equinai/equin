import { join } from "node:path";
import type { Check } from "@plugins/framework/plugins/tooling/core";
import { getWorktreeRoot } from "@plugins/infra/plugins/spawn/core";
import { readFile } from "@plugins/packages/plugins/timed-fs/core";
import { declaredDeps } from "@plugins/infra/plugins/deps/deps";
import {
  catalogueEntries,
  LIST_ENTRIES_FILE,
} from "@plugins/integrations/plugins/billing/core";
import type { DownloadSource } from "../deps";

// Compensates for: the external-service catalogue is a server data list,
// and a dependency declaration (deps/, loaded with no server) can name its
// service but cannot contribute it — so a service no barrel lists would be
// downloaded from with no billing answer shown.
const servicesListed: Check = {
  id: "download:services-listed",
  description:
    "Every download dependency's service (download({ service }), infra/deps) is listed in the external-service catalogue (integrations/billing): its declaring plugin contributes ExternalService(service) from a server or machine barrel — so no dependency download reaches a host the catalogue does not account for",
  async run() {
    const root = await getWorktreeRoot();
    const listed = new Map(
      catalogueEntries(
        await readFile(join(root, LIST_ENTRIES_FILE), "utf8"),
      ).map((e) => [e.id, e]),
    );
    const offenders: string[] = [];
    for (const dep of await declaredDeps()) {
      if (dep.source.kind !== "download") continue;
      const { service } = dep.source as Partial<DownloadSource>;
      if (service === undefined) {
        offenders.push(
          `${dep.id} (${dep.owner}): a download source with no service — declare it with download({ service, files })`,
        );
        continue;
      }
      const entry = listed.get(service.id);
      if (entry === undefined)
        offenders.push(
          `${dep.id} (${dep.owner}): service "${service.id}" is in no barrel's ExternalService list`,
        );
      else if (entry.hosts.join(",") !== service.entry.hosts.join(","))
        offenders.push(
          `${dep.id} (${dep.owner}): service "${service.id}" is listed with hosts ${entry.hosts.join(", ")}, declared with ${service.entry.hosts.join(", ")} — a second declaration under the same id`,
        );
    }
    if (offenders.length === 0) return { ok: true };
    return {
      ok: false,
      message: `${offenders.length} download dependenc(ies) download from a service the catalogue does not list:\n    ${offenders.sort().join("\n    ")}`,
      hint: [
        "List the service in its declaring plugin's server (or machine) barrel: `contributions: [ExternalService(<service>)]` (integrations/billing/server), then `./equin build` so the catalogue regenerates.",
        "Compensates for: a dependency declaration (deps/) can name its service but cannot contribute it to the server catalogue.",
      ].join("\n"),
    };
  },
};

export default [servicesListed] satisfies Check[];
