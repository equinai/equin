import { z } from "zod";
import { defineEndpoint } from "@plugins/infra/plugins/endpoints/core";

/**
 * How the leased Chromium shows itself: the e2e harness's two windowless
 * displays (`browserDisplay`). `headless-shell` is the headless shell on the
 * machine's GPU; `chrome` the real Chrome binary in its own headless mode.
 * Never a window: a sandboxed script is an agent's.
 */
export const OutsideBrowserDisplaySchema = z.enum(["headless-shell", "chrome"]);
export type OutsideBrowserDisplay = z.infer<typeof OutsideBrowserDisplaySchema>;

/**
 * Ask the backend for a browser outside the sandbox. Everything a caller may
 * choose is here: the display, and the Unix socket it listens on — the lease.
 * The lease process connects to it, reads the caller's token from it, says
 * where its browser server listens
 * ({@link LeaseGreetingSchema}), and closes the browser when the socket
 * closes, however the script ended.
 *
 * Not `agentWrite`: the call carries no agent-origin headers (it is the
 * script's own request, like an agent's MCP call), and it writes nothing on
 * the deploy it reaches.
 */
export const startOutsideBrowser = defineEndpoint({
  route: "POST /api/agent-sandbox/outside-browsers",
  body: z.object({
    display: OutsideBrowserDisplaySchema,
    /** Absolute path of the Unix socket the caller listens on. */
    holdSocket: z.string().min(1).max(1024),
    /**
     * What the caller's socket says first to whoever connects. The lease
     * process launches nothing and writes nothing until it has read it there:
     * proof that the socket is the caller's own, so the endpoint cannot be
     * used to make a process outside the sandbox talk to some other socket.
     */
    token: z.string().regex(/^[0-9a-f]{32}$/),
  }),
  response: z.object({ lease: z.string() }),
  needsMachine: { feature: "Starting a browser for a sandboxed script" },
});

/** The one line a lease process writes on the hold socket once it has (or has not) a browser. */
export const LeaseGreetingSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    /** The browser server's WebSocket endpoint, on loopback. */
    endpoint: z.string(),
    /** The Playwright version serving it: a client connects on the same minor only. */
    playwright: z.string(),
  }),
  z.object({ ok: z.literal(false), error: z.string() }),
]);
export type LeaseGreeting = z.infer<typeof LeaseGreetingSchema>;
