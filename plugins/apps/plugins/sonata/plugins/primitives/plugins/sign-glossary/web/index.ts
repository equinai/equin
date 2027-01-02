import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";

export { ExplanationTip } from "./internal/explanation-tip";

export default {
  description:
    "What the signs and words of a score are called and what to do at the piano, for the sheet and the piano roll alike: the signs drawn on both, the dynamics, a key signature, an accidental, and the glossary of printed words (core); ExplanationTip draws one in a hover box. One it does not know has no explanation.",
} satisfies PluginDefinition;
