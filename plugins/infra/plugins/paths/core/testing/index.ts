// A test runs on a data root of its own (`../internal/test-data-root.ts`):
// what the bun:test preload asserts, and the one way a suite names something
// of the machine's it needs.
export { assertTestDataRoot, hostDataPath } from "./test-root";
