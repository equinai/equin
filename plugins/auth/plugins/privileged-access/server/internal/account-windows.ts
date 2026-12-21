import { db } from "@plugins/database/server";
import { HttpError, implement } from "@plugins/infra/plugins/endpoints/server";
import { isMain } from "@plugins/infra/plugins/runtime-identity/core";
import { readAccountWindows, recordAccountWrite } from "../../core";
import { decideAccountWrite, openAccountWindows } from "./account-write";
import { notifyGrantsChanged } from "./permissions";

/** Account windows live in main's records alone: every other backend asks main. */
function requireMain(what: string): void {
  if (!isMain())
    throw new HttpError(
      409,
      `${what} is answered by main's backend alone: account windows are main's records.`,
    );
}

/** Central's question for one write of an agent checkout (see {@link recordAccountWrite}). */
export const handleRecordAccountWrite = implement(
  recordAccountWrite,
  async ({ body }) => {
    requireMain("An account write");
    const out = await db.transaction((tx) =>
      decideAccountWrite(tx, { ...body, at: new Date() }),
    );
    if (out.changed !== null) notifyGrantsChanged([out.changed]);
    return out.answer;
  },
);

export const handleReadAccountWindows = implement(
  readAccountWindows,
  async ({ params }) => {
    requireMain("Reading a checkout's account windows");
    return openAccountWindows(db, params.checkout, new Date());
  },
);
