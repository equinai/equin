import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";

export {
  ActionFormProvider,
  ActionFormShield,
  MenuItemForm,
  PanelRowsForm,
  RowsOnlyItem,
  useActionDone,
  useActionForm,
  useHoldShrink,
  type ActionForm,
  type ItemFormChannel,
  type ShrinkLadder,
  type YieldEagerness,
} from "./internal/action-form";
export { ActionRowMark, useActionRowMark } from "./internal/row-mark";

export default {
  description:
    "The form channel between a widget and the region that hosts it: useActionForm declares the smaller forms a widget can render ITSELF as (and how eagerly it yields room) and reads back the form the region assigned; ActionFormProvider is a region's per-item channel; MenuItemForm / PanelRowsForm are the static regions that draw actions as menu items or as labelled rows; RowsOnlyItem holds one action of a rows-only list (a phone's More sheet) to its row form, throwing when it renders without offering it; ActionRowMark is a host's mark every action row below draws after its label. A leaf (React only), so a primitive below action-presentation's row renderer — row-actions' touch fold — can ask its actions for their labelled form.",
  contributions: [],
} satisfies PluginDefinition;
