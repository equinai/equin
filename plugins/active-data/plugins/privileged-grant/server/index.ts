import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { idChipServer } from "@plugins/active-data/plugins/id-chip/server";
import { privilegedGrantIdKind } from "@plugins/auth/plugins/privileged-access/core";
import { PRIVILEGED_GRANT_CHIP_SURFACES } from "../core";
import { resolveGrantReferent } from "./internal/referent";

export default {
  description:
    "The privileged-grant id chip's server half (idChipServer): resolves a `pgr-<id>` to Write to main / Root on <server> for the id registry and for model-read text.",
  contributions: [
    ...idChipServer({
      kind: privilegedGrantIdKind,
      surfaces: PRIVILEGED_GRANT_CHIP_SURFACES,
      resolve: resolveGrantReferent,
    }),
  ],
} satisfies ServerPluginDefinition;
