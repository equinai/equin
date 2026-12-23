import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { IdKinds } from "@plugins/ids/web";
import { pianoSessionIdKind } from "../core";

export default {
  description:
    "Registers the piano session id kind (piano) in the browser. No Sonata surface shows the sessions yet; Debug → Piano sessions lists them.",
  contributions: [IdKinds.Kind({ kind: pianoSessionIdKind })],
} satisfies PluginDefinition;
