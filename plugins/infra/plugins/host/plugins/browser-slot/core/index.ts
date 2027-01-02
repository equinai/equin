// `core/` here means RUNTIME-NEUTRAL NODE, not web-safe (`node:net`): its two
// ends are a CLI command and an `e2e/` module, whose rows share no other folder.
export { leaseBrowserSlot, shareBrowserSlot } from "./internal/lease";
export type { BrowserSlotLease } from "./internal/lease";
export { serveBrowserSlot } from "./internal/serve";
export type { RunSlot, ServedBrowserSlot } from "./internal/serve";
