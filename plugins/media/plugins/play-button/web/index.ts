import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";

export { PlayButton, type PlayButtonProps } from "./components/play-button";

export default {
  description:
    "The round Play / Pause of a player's transport: <PlayButton playing onToggle shortcut? playLabel? disabled? ring? />. Shows Pause while playing, wears the theme's primary-action paint (icon-button's PrimaryActionLook: primaryAction / primaryActionForeground, primaryActionSize / primaryActionIcon / primaryActionBorder, shadow-primary-action, and shadow-primary-action-playing while it plays), and with `ring` a ring of the accent while playing, whose room is held at rest.",
} satisfies PluginDefinition;
