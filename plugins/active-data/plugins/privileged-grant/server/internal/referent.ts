import { db } from "@plugins/database/server";
import { readGrant } from "@plugins/auth/plugins/privileged-access/server";
import type { IdReferent } from "@plugins/ids/server";

/** A `pgr-<id>`'s title, for text a model reads. */
export async function resolveGrantReferent(id: string): Promise<IdReferent> {
  const grant = await readGrant(db, id);
  return grant ? { found: true, title: grant.title } : { found: false };
}
