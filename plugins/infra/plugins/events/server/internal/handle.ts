import { eq } from "drizzle-orm";
import { db } from "@plugins/database/server";
import { implement, HttpError } from "@plugins/infra/plugins/endpoints/server";
import {
  listEmissions,
  listTriggers,
  deleteTriggerEndpoint,
  patchTriggerEndpoint,
} from "../../core";
import { deleteTrigger } from "./trigger";
import { writeTriggerTables } from "./trigger-tables";
import { loadEmissions, loadTriggers } from "./resources";

export const handleListEmissions = implement(listEmissions, async ({ req }) => {
  const url = new URL(req.url);
  const limit = Math.min(Number(url.searchParams.get("limit") ?? 200), 1000);
  return loadEmissions(limit);
});

export const handleListTriggers = implement(listTriggers, async () => {
  return { rows: await loadTriggers() };
});

export const handleDeleteTrigger = implement(
  deleteTriggerEndpoint,
  async ({ params }) => {
    if (!params.id) throw new HttpError(400, "id required");
    await deleteTrigger(params.id);
  },
);

export const handlePatchTrigger = implement(
  patchTriggerEndpoint,
  async ({ params, body }) => {
    if (!params.id) throw new HttpError(400, "id required");
    await writeTriggerTables((table, c) =>
      db
        // biome-ignore lint/suspicious/noExplicitAny: dynamic column access on untyped PgTable.
        .update(table as any)
        .set({ enabled: body.enabled })
        .where(eq(c.id, params.id)),
    );
  },
);
