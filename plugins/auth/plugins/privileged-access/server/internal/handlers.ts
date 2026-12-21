import { db } from "@plugins/database/server";
import { HttpError, implement } from "@plugins/infra/plugins/endpoints/server";
import {
  bootstrapApprover,
  changeApprovers,
  setMainWriteEnforce,
} from "../../core";
import { ApprovalRefused } from "./approve";
import {
  bootstrapApprover as bootstrap,
  changeApprovers as change,
} from "./approvers";
import { setEnforce } from "./main-write";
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
