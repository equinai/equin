// Shared CLI machinery, not a command (no default export): the CLI mapper runs
// a hand-off op through this when the guard exported the call's deadline.
export { runHandedOff } from "./handoff";
export { adoptCallDeadlineArg, takeCallDeadline } from "./call-deadline";
