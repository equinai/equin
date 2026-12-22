import { z } from "zod";
import { definePermission } from "@plugins/auth/plugins/privileged-access/server";
import { wakeAfterTurn } from "@plugins/auth/plugins/privileged-access/machine";
import { envName } from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import {
  inFolder,
  tildePath,
} from "@plugins/infra/plugins/launcher/plugins/granted-folders/core";
import {
  allowAlways,
  alwaysFoldersInForce,
  closeFolderWindow,
  joinAlways,
  openFolderWindow,
} from "@plugins/infra/plugins/launcher/plugins/granted-folders/machine";
import { HOME_DIR } from "@plugins/infra/plugins/paths/plugins/data-root-layout/core";
import { runTracked } from "@plugins/infra/plugins/runtime-profiler/core";
import { FOLDER_WRITE_ID } from "../../core";
import { closedPlaces, findFolder } from "./resolve";
import { alwaysFoldersServed } from "./served";

const shown = (path: string) => tildePath(path, HOME_DIR);

const mayWrite = (path: string) =>
  `Your commands and your Write and Edit tools may now write in ${path} and every folder below it.`;

/** The folder by its real path, and what approving it takes as judged when it was asked for (`judgeFolder`). */
interface FolderScope {
  [key: string]: unknown;
  path: string;
  level: "approved" | "signed";
}

/**
 * Write in one folder outside the launch's write list. Enforced by the
 * launcher: the grant is a line of `launcher/granted-folders`' record, which
 * every agent start adds to the one write list the Bash sandbox and the
 * Write/Edit guard both read.
 *
 * A click approves it. Touch ID for the home itself and what opens everything
 * else below it (`judgeFolder`), which "Always allow" is never offered for.
 */
export const folderWrite = definePermission<FolderScope, { path: string }>({
  id: FOLDER_WRITE_ID,
  summary: "Write in a folder outside its own",
  scope: z.strictObject({
    path: z.string().startsWith("/"),
    level: z.enum(["approved", "signed"]),
  }),
  ask: {
    input: z.strictObject({ path: z.string().min(1) }),
    resolve: async ({ path: typed }, asker) => {
      const found = await findFolder(typed, HOME_DIR, await closedPlaces());
      if (found.kind === "refused")
        return { kind: "refused", message: found.why };
      const { path, verdict } = found;
      if (verdict.kind === "refused")
        return {
          kind: "refused",
          message: `${shown(path)} cannot be asked for: ${verdict.why}.`,
        };
      const always = (await alwaysFoldersInForce()).find((f) =>
        inFolder(path, f.path),
      );
      if (always === undefined)
        return { kind: "scope", scope: { path, level: verdict.level } };
      // Allowed after this agent started: its next start has it, and the
      // wake-up is what restarts it.
      await joinAlways(always, asker.conversationId);
      await wakeAfterTurn(
        asker,
        `The user always allows agents to write in ${shown(always.path)}, so nobody was asked. ${mayWrite(always.path)}
You were restarted if your session did not have it yet: anything you had running in the background was then ended.`,
      );
      return {
        kind: "held",
        message: `The user already always allows agents to write in ${shown(always.path)}: nobody needs to be asked. END YOUR TURN now: you are woken with it on your write list.`,
      };
    },
  },
  level: ({ level }) => level,
  signedScope: ({ path }) => ({ path }),
  title: ({ path }) => `Write in ${shown(path)}`,
  subject: ({ path }) => `write in ${shown(path)} and every folder below it`,
  lifetime: { kind: "window", defaultMinutes: 60, maxMinutes: 720 },
  guidance: `write in a folder outside your write list (your workspace, $${envName("SCRATCH")}, $${envName("OUTPUT")}/<topic>/), with commands and with Write / Edit alike. Ask only when the file must be THERE: the user named that folder, or a program reads it from there; anything else you want to keep goes in $${envName("OUTPUT")}. \`scope: { path: "~/Downloads" }\`: one folder, a full path or ~/…, as narrow as the task allows (it covers every folder below it). The user may allow it for good, for every agent. Taking it up restarts you: whatever you have running in the background ends, so ask before you start any. A click approves it; ~ itself, ~/.ssh, ~/Library and ~/.claude take Touch ID.`,
  opened: (_grant, { path }) => mayWrite(path),
  afterClose: ({ path }) =>
    `${shown(path)} leaves your write list when you are next restarted (at your next turn, or once what you run in the background has ended); do not write there any more.`,
  atNextStart: {
    open: (grant, { path }, expiresAt) =>
      openFolderWindow({
        grantId: grant.id,
        path,
        conversationId: grant.conversationId,
        expiresAt: expiresAt.toISOString(),
      }),
    closeByUser: (grant) => closeFolderWindow(grant.id, "user"),
    always: {
      allow: async (grant, { path }) => {
        await allowAlways({
          path,
          conversationId: grant.conversationId,
          reason: grant.reason,
          at: new Date().toISOString(),
        });
        alwaysFoldersServed.notify();
      },
      opened: ({ path }) => mayWrite(path),
    },
  },
  onChange(grant) {
    // The record holds the window's end itself; this is every earlier close
    // but the user's, which is done before it is told (`closeByUser`).
    if (grant.state !== "closed" || grant.closeReason === "user") return;
    void runTracked("folder-write.close-window", () =>
      closeFolderWindow(grant.id, "other"),
    );
  },
});
