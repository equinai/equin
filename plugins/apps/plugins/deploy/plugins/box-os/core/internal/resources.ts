import { z } from "zod";
import { cappedRecord } from "@plugins/packages/plugins/list-bound/core";
import { nullable } from "@plugins/fields/core";
import { dateField } from "@plugins/fields/plugins/date/plugins/config/core";
import { jsonField } from "@plugins/fields/plugins/json/plugins/config/core";
import { defineExtensionShape } from "@plugins/infra/plugins/entity-extensions/core";
import { defineEndpoint } from "@plugins/infra/plugins/endpoints/core";
import { liveCollection } from "@plugins/network/plugins/live/core";
import { BoxOsFailingSchema } from "./failing";
import { BOX_OS_PACKAGE_NAMES_MAX, BoxOsReadSchema } from "./facts";

/**
 * One row per server: the last OS probe (`deploy_servers_ext_os`). `read` is
 * the probe's outcome — the facts, or why the box could not be read.
 * `securitySeen` (package → epoch ms) / `caddySince` are when this computer
 * first saw each waiting security update / Caddy behind, kept across probes
 * (the box dates neither).
 * `failing` is set while `read` is a failure: since when, and the last reading
 * that answered, which the failure does not erase.
 * No row: never checked.
 */
export const boxOsShape = defineExtensionShape({
  key: "serverId",
  fields: {
    checkedAt: dateField(),
    read: jsonField({ schema: BoxOsReadSchema }),
    failing: nullable(jsonField({ schema: BoxOsFailingSchema })),
    securitySeen: jsonField({
      schema: cappedRecord(z.number(), { max: BOX_OS_PACKAGE_NAMES_MAX }),
    }),
    caddySince: nullable(dateField()),
  },
});
export const BoxOsRowSchema = boxOsShape.schema;
export type BoxOsRow = z.infer<typeof BoxOsRowSchema>;

/**
 * Every server's last OS probe, read whole: the health report's row set
 * draws one row per server.
 */
export const boxOsRows = liveCollection("deploy.box-os", {
  from: boxOsShape,
  id: "serverId",
  all: {
    orderBy: [["checkedAt", "asc"]],
    unbounded: {
      reason:
        "one row per hand-registered server (a handful of boxes); the health report draws every one",
      // The server registry's own budget: one row per server at most.
      budget: 20,
    },
  },
});

/** Probe one server's OS now and record it (the row updates live). 404 for an unknown server. */
export const checkBoxOs = defineEndpoint({
  route: "POST /api/deploy/servers/:id/os-check",
});
