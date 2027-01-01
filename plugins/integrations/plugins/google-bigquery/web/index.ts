import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";

export {
  useBigQueryAccess,
  type BigQueryAccess,
} from "./internal/use-bigquery-access";
export { BigQueryGrantButton } from "./internal/bigquery-grant-button";

export default {
  description:
    "The read-only BigQuery scope on the shared Google connection, web half: useBigQueryAccess(permission) (granted / missing / disconnected, as a read) and BigQueryGrantButton (the scope-grant popup), both for the caller's own OAuth permission.",
} satisfies PluginDefinition;
