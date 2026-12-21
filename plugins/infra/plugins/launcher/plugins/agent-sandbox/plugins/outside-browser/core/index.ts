// `core/` here holds the wire contract (portable) and the script-side client
// (`leaseOutsideBrowser`: Node — a Unix socket, the agent's environment).
// Never import it from a page.
export {
  LeaseGreetingSchema,
  OutsideBrowserDisplaySchema,
  startOutsideBrowser,
} from "./internal/protocol";
export type { LeaseGreeting, OutsideBrowserDisplay } from "./internal/protocol";
export { leaseOutsideBrowser } from "./internal/lease";
export type { OutsideBrowserLease } from "./internal/lease";
