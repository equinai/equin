import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";

export { OutboxConsumer, outboxConsumerOf } from "./internal/consumer";
export type { OutboxConsumerSpec } from "./internal/consumer";

export default {
  description:
    "The report outbox's consumer kind: OutboxConsumer({ kind, description, record }) claims an outbox entry kind that is not a report, so main's drain hands each such entry to the plugin's own record() instead of the reports engine (the guard hook's bypass notes). A leaf, so a contributor does not import the drain.",
} satisfies ServerPluginDefinition;
