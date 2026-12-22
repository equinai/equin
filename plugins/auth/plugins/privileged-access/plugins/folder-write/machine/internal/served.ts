import {
  recordAlwaysRemoved,
  requireUserBrowser,
} from "@plugins/auth/plugins/privileged-access/server";
import { db } from "@plugins/database/server";
import { implementMachine } from "@plugins/infra/plugins/endpoints/machine";
import { tildePath } from "@plugins/infra/plugins/launcher/plugins/granted-folders/core";
import {
  alwaysFolders as readAlwaysFolders,
  removeAlways,
  stillThatFolder,
} from "@plugins/infra/plugins/launcher/plugins/granted-folders/machine";
import { HOME_DIR } from "@plugins/infra/plugins/paths/plugins/data-root-layout/core";
import { serveValue } from "@plugins/network/plugins/live/machine";
import { alwaysFolders, FOLDER_WRITE_ID, removeAlwaysFolder } from "../../core";

/** The always-allowed folders, pushed again by whoever changes them: this backend alone writes its record. */
export const alwaysFoldersServed = serveValue(alwaysFolders, {
  source: "external",
  changes: "notified",
  loader: async () =>
    Promise.all(
      (await readAlwaysFolders()).map(
        async ({ path, conversationId, reason, at }) => ({
          path,
          conversationId,
          reason,
          at,
          shown: tildePath(path, HOME_DIR),
          inForce: await stillThatFolder(path),
        }),
      ),
    ),
});

/** Stop allowing `path`: agents lose it at their next start, or an idle one at its next turn. */
export async function takeBack(path: string): Promise<void> {
  if (!(await removeAlways(path))) return;
  await recordAlwaysRemoved(db, FOLDER_WRITE_ID, tildePath(path, HOME_DIR));
}

export const handleRemoveAlwaysFolder = implementMachine(
  removeAlwaysFolder,
  async ({ body, req }) => {
    requireUserBrowser(req);
    try {
      await takeBack(body.path);
    } finally {
      alwaysFoldersServed.notify();
    }
  },
);
