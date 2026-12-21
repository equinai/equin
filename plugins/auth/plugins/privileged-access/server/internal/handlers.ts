import { db } from "@plugins/database/server";
import { HttpError, implement } from "@plugins/infra/plugins/endpoints/server";
import {
  bootstrapApprover,
  changeApprovers,
  setMainWriteEnforce,
  setPermissionLevel,
} from "../../core";
import { ApprovalRefused } from "./approve";
import {
  bootstrapApprover as bootstrap,
  changeApprovers as change,
} from "./approvers";
import { raisePermission } from "./levels";
import { setEnforce } from "./main-write";
import { findPermission } from "./permissions";
import { expectedSite } from "./site";
import { requireUserBrowser } from "./user-browser";

/** An approval the user's request does not meet: a 409 carrying the sentence. */
export async function refusedAs409<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof ApprovalRefused) throw new HttpError(409, err.message);
    throw err;
  }
}

export const handleBootstrapApprover = implement(
  bootstrapApprover,
  async ({ body, req }) => {
    requireUserBrowser(req);
    await refusedAs409(() =>
      db.transaction((tx) => bootstrap(tx, body, expectedSite(), new Date())),
    );
  },
);

export const handleChangeApprovers = implement(
  changeApprovers,
  async ({ body, req }) => {
    requireUserBrowser(req);
    await refusedAs409(() =>
      db.transaction((tx) => change(tx, body, expectedSite(), new Date())),
    );
  },
);

export const handleSetEnforce = implement(
  setMainWriteEnforce,
  async ({ body, req }) => {
    requireUserBrowser(req);
    await db.transaction((tx) => setEnforce(tx, body.enforce));
  },
);

export const handleSetPermissionLevel = implement(
  setPermissionLevel,
  async ({ params, body, req }) => {
    requireUserBrowser(req);
    const permission = findPermission(params.permission);
    if (permission === null)
      throw new HttpError(404, `No permission "${params.permission}".`);
    const out = await db.transaction((tx) =>
      raisePermission(tx, permission, body.level, new Date()),
    );
    if (out.kind === "refused") throw new HttpError(409, out.message);
  },
);
