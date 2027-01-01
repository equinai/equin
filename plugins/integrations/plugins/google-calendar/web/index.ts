import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";

export {
  useCalendarAccess,
  type CalendarAccess,
} from "./internal/use-calendar-access";
export { CalendarGrantButton } from "./internal/calendar-grant-button";

export default {
  description:
    "The calendar scope on the shared Google connection, web half: useCalendarAccess(permission) (granted / missing / disconnected, as a read) and CalendarGrantButton (the scope-grant popup), both for the caller's own OAuth permission.",
} satisfies PluginDefinition;
