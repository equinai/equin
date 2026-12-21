import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { IdKinds } from "@plugins/ids/web";
import { notedIdKind } from "../core";

export { NotedView } from "./components/noted-view";

export default {
  description:
    "The Noted log's list in Settings → Privileged access (NotedView): every guard bypass an agent used — the guard, the call, the agent's reason, the conversation and when — as a bounded live DataView grouped by guard with counts.",
  contributions: [IdKinds.Kind({ kind: notedIdKind })],
} satisfies PluginDefinition;
