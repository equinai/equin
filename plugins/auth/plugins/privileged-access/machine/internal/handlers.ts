import { db } from "@plugins/database/server";
import { HttpError } from "@plugins/infra/plugins/endpoints/server";
import { implementMachine } from "@plugins/infra/plugins/endpoints/machine";
import {
  approveGrant as approveGrantEndpoint,
  closeGrant as closeGrantEndpoint,
  denyGrant as denyGrantEndpoint,
} from "../../core";
import {
  approveGrant,
  closeGrant,
  denyGrant,
  expectedSite,
  readGrant,
  expireWindowJob,
  findPermission,
  notifyGrantsChanged,
  refusedAs409,
  requireUserBrowser,
} from "../../server";
import { tellClosedAfterTurn, tellGrantAfterTurn } from "./tell-job";
import { closedByUserText, deniedText, openedText, tellAgent } from "./tell";

export const handleApproveGrant = implementMachine(
  approveGrantEndpoint,
  async ({ params, body, req }) => {
    requireUserBrowser(req);
    try {
      return await refusedAs409(() =>
        approveGrant(db, params.grantId, body, expectedSite(), new Date(), {
          permission: findPermission,
          scheduleExpiry: async (grant, expiresAt) => {
            await expireWindowJob.enqueue(
              { grantId: grant.id },
              { runAt: expiresAt },
            );
          },
          deliverAlways: tellGrantAfterTurn,
          deliver: async (grant, opened) => {
            // Its permission is told as soon as it is open, before the (slow)
            // telling: a checkout's backend holds main's answer until main
            // announces, so a main that died while telling would leave an
            // account window's banner off.
            notifyGrantsChanged([grant]);
            const permission = findPermission(grant.permission);
            if (permission === null)
              throw new Error(
                `grant ${grant.id} opened for ${grant.permission}, which no plugin declares`,
              );
            if (permission.lifetime.kind === "once") {
              // Its end closes it and tells the agent (`finishOnce`).
              await permission.lifetime.start(grant, permission.scopeOf(grant));
              return { kind: "delivered" };
            }
            if (permission.atNextStart !== undefined) {
              // The job closes it when its agent turns out unreachable.
              await tellGrantAfterTurn(grant);
              return { kind: "delivered" };
            }
            return tellAgent(grant, openedText(permission, grant, opened));
          },
        }),
      );
    } finally {
      // Closed again at once (not delivered, or the telling threw), or refused:
      // whoever shows it reads where the grant stands now either way.
      const grant = await readGrant(db, params.grantId);
      if (grant !== null) notifyGrantsChanged([grant]);
    }
  },
);

export const handleDenyGrant = implementMachine(
  denyGrantEndpoint,
  async ({ params, body, req }) => {
    requireUserBrowser(req);
    const denied = await denyGrant(db, params.grantId, body.note, new Date());
    if (denied === null)
      throw new HttpError(409, "This request is no longer waiting.");
    // A denial the agent cannot hear (closed meanwhile) needs no telling.
    await tellAgent(denied, deniedText(denied));
  },
);

export const handleCloseGrant = implementMachine(
  closeGrantEndpoint,
  async ({ params, req }) => {
    requireUserBrowser(req);
    const grant = await readGrant(db, params.grantId);
    const permission = grant === null ? null : findPermission(grant.permission);
    if (
      grant?.state === "open" &&
      permission?.lifetime.kind === "once" &&
      (await permission.lifetime.stop(grant)) === "stopping"
    )
      return;
    const applied = permission?.atNextStart;
    if (grant?.state === "open") await applied?.closeByUser(grant);
    const closed = await closeGrant(db, params.grantId, "user", new Date());
    if (closed === null)
      throw new HttpError(409, "This window is already closed.");
    notifyGrantsChanged([closed]);
    if (applied !== undefined) {
      await tellClosedAfterTurn(closed);
      return;
    }
    await tellAgent(
      closed,
      closedByUserText(findPermission(closed.permission), closed),
    );
  },
);
