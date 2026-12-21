import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { idChip } from "@plugins/active-data/plugins/id-chip/web";
import { privilegedGrantIdKind } from "@plugins/auth/plugins/privileged-access/core";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { PRIVILEGED_GRANT_CHIP_SURFACES } from "../core";
import { useGrantPane, useGrantReferent } from "./internal/presenter";

export default {
  description:
    "Renders a bare `pgr-<id>` as the generic id chip (Write to main, or Root on <server>) that opens the grant's card in Settings → Permissions, and presents the privileged-grant id kind to the id registry.",
  contributions: [
    ...idChip({
      presenter: {
        kind: privilegedGrantIdKind,
        icon: symbol("shield"),
        useReferent: useGrantReferent,
        usePane: useGrantPane,
      },
      surfaces: PRIVILEGED_GRANT_CHIP_SURFACES,
    }),
  ],
} satisfies PluginDefinition;
