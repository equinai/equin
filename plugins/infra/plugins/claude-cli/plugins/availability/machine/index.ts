import type { MachinePluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { recheckClaudeCode } from "../core";
import { handleRecheck } from "./internal/handle-recheck";
import {
  startActiveAccountWatch,
  stopActiveAccountWatch,
} from "./internal/active-account-watch";
import {
  startSystemLoginWatch,
  stopSystemLoginWatch,
} from "./internal/system-login-watch";
import { claudeCodeStatusServed } from "./internal/status-served";

export default {
  description:
    "Claude Code availability, desktop-only half: serves the claude-code-status push value (the server half's last probe answer, pushed whenever it changes) and POST /api/claude-code/recheck — both declared needsMachine, so a host without the computer answers them unavailable — and watches the accounts file, so switching the active account to one with its own credential wakes the launches the computer's sign-in held back, and follows the computer's login, so signing in as another claude.ai account — which leaves Claude Code ready, and so asks for no probe — is probed at once: everything keyed off a probe (the usage limits shown, the quota watch, model discovery) follows the new login.",
  httpRoutes: {
    [recheckClaudeCode.route]: handleRecheck,
  },
  contributions: [...claudeCodeStatusServed.declare],
  onReady: async () => {
    await startActiveAccountWatch();
    await startSystemLoginWatch();
  },
  onShutdown: async () => {
    stopActiveAccountWatch();
    await stopSystemLoginWatch();
  },
} satisfies MachinePluginDefinition;
