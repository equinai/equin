import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { IdKinds } from "@plugins/ids/server";
import { notedIdKind } from "../core";
import { notedConsumer } from "./internal/consumer";
import { privilegedNotedServed } from "./internal/resources";
import { notedRetention } from "./internal/retention";

export { recordNoted } from "./internal/record";

export default {
  description:
    "The Noted log (step 1 of the one permission system): every guard bypass an agent used, as the guard hook wrote it into the report outbox (kind permission.noted), kept by main's drain in privileged_noted (permission guard.<guard>, the call's bypass id, the call in one line, the agent's reason, conversation, session, subagent, checkout) and served live (privileged-access.noted). Never a report. Kept 90 days and at most 100,000 rows.",
  contributions: [
    ...privilegedNotedServed.declare,
    IdKinds.Kind({ kind: notedIdKind }),
    notedConsumer,
  ],
  register: [notedRetention],
} satisfies ServerPluginDefinition;
