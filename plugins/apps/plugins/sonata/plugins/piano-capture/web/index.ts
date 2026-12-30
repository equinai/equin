import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { ConfigV2 } from "@plugins/config_v2/web";
import { IdKinds } from "@plugins/ids/web";
import { pianoCaptureConfig, pianoSessionIdKind } from "../core";

export default {
  description:
    "Registers the piano session id kind (piano) and the Record my piano setting in the browser. No Sonata surface shows the sessions yet; Debug → Piano sessions lists them.",
  contributions: [
    ConfigV2.WebRegister({ descriptor: pianoCaptureConfig }),
    IdKinds.Kind({ kind: pianoSessionIdKind }),
  ],
} satisfies PluginDefinition;
