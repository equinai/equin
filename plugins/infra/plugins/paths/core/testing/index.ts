// Test fixtures for the data root: a throwaway root for a test file, and the
// switch the `bun test` preload throws to make a test's own declarations
// resolve only under one.
export { throwawayDataRootForFile } from "./throwaway-data-root";
export { markTestProcessForDataDirs } from "../internal/data-dir";
