// `core/` here means RUNTIME-NEUTRAL NODE, not web-safe: a child process
// reports its waits over a unix socket (`node:net`). It lives in `core/`
// because the lock primitives that call it do (`packages/flock`,
// `packages/single-flight`). No npm package is reachable from it: the CLI
// bootstrap's checkout lock loads it before `bun install`.
export { askWait, recordWaits, UNRECORDED, waitWords } from "./internal/wait";
export type { Wait, WaitEnd, WaitOn, WaitRecorder } from "./internal/wait";
export {
  createSlowWaits,
  MAX_SLOW_WAITS,
  SLOW_WAIT_MS,
} from "./internal/slow-waits";
export type { SlowWaitSink } from "./internal/slow-waits";
export { serveChildWaits } from "./internal/serve";
export type { ChildWaits } from "./internal/serve";
