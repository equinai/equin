import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { attachmentRenderer } from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/plugins/attachment/web";
import { SandboxInstructionsView } from "./components/sandbox-instructions-view";

export default {
  description:
    "Renders the sandbox_instructions attachment — what Claude Code told the agent about the sandbox its Bash commands run in — as one collapsed row in the context fold, opening to the full text.",
  contributions: [
    ...attachmentRenderer({
      match: "sandbox_instructions",
      component: SandboxInstructionsView,
      role: "context",
    }),
  ],
} satisfies PluginDefinition;
