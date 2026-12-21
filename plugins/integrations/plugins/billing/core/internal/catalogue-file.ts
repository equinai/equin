import type { ServiceTransport } from "./entry";

/**
 * Where the build writes every server data list's entries, the
 * external-service catalogue among them (repo-relative): what a check reads
 * the catalogue from without booting a server.
 */
export const LIST_ENTRIES_FILE =
  "plugins/framework/plugins/server-core/core/list-entries.generated.ts";

/** One catalogue entry as the build's list entries spell it — what the checks read of it. */
export interface CatalogueEntry {
  id: string;
  transport: ServiceTransport;
  hosts: string[];
  consoleUrl: string;
}

/**
 * Every entry of the external-service catalogue, read from the build's list
 * entries (`list-entries.generated.ts`: one `{ node, entry: <json> }` line per
 * entry). Throws when the list is missing or reads empty: a check that cannot
 * see the catalogue never passes.
 */
export function catalogueEntries(generated: string): CatalogueEntry[] {
  const start = generated.indexOf('"external-services": [');
  if (start === -1)
    throw new Error(
      'the build\'s list entries have no "external-services" list: run ./equin build',
    );
  const end = generated.indexOf("\n  ],", start);
  const entries: CatalogueEntry[] = [];
  for (const line of generated.slice(start, end).split("\n")) {
    const m = /entry: (\{.*\}) \},?\s*$/.exec(line);
    if (m === null) continue;
    entries.push(JSON.parse(m[1]!) as CatalogueEntry);
  }
  if (entries.length === 0)
    throw new Error("the external-service catalogue read empty: a parse bug");
  return entries;
}
