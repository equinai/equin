import type { ComponentType } from "react";
import { defineRenderSlot } from "@plugins/primitives/plugins/slot-render/web";

/** Settings → Permissions, open to the plugins that keep something of their own there. */
export const PermissionSettings = {
  /** What a permission's plugin lets the user see and take back (its always-allowed folders), below the declared permissions. */
  Section: defineRenderSlot<{ id: string; component: ComponentType }>({
    docLabel: (s) => s.id,
  }),
};
