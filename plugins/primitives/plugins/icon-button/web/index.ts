import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";

export {
  IconButton,
  type IconButtonProps,
  type IconButtonPropsWithout,
} from "./components/icon-button";
export { PrimaryActionLook } from "./components/primary-action-look";

export default {
  description:
    "Ghost icon button with tooltip. Composes Button + Tooltip into a single component. PrimaryActionLook: the region hosting a view's one primary action (a card's Play) wraps it in this, and every IconButton inside draws as the round, filled, raised lg button — the action gives only its icon, label and handler (a card's Play, a player's transport Play). Its fill, glyph, shadow, size and edge are theme tokens (primaryAction / primaryActionForeground, shadow-primary-action, primaryActionSize / primaryActionBorder / primaryActionIcon; default the accent disc) — a mock's ink-filled round Play is a theme setting, never hand CSS.",
  contributions: [],
} satisfies PluginDefinition;
