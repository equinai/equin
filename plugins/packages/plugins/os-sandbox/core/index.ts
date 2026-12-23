// `core/` here means RUNTIME-NEUTRAL NODE, not web-safe: the binding is
// `bun:ffi` (as packages/proc-table). Never import it from `web/`.
export { insideOsSandbox, runsOutsideOsSandbox } from "./internal/os-sandbox";
