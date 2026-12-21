// Test helpers other suites reuse. Only test code may import a testing barrel.
// `canWriteOwnDarwinTier`: the skip condition of a suite that changes a
// process's darwinbg tier for real (false inside Claude Code's Bash sandbox).
export { canWriteOwnDarwinTier } from "../internal/darwin-background";
