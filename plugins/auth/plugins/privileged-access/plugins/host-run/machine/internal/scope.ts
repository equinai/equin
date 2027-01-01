import { z } from "zod";

/** One command, run by the user's shell in `cwd`. */
export const HostRunScopeSchema = z.strictObject({
  command: z.string(),
  cwd: z.string().startsWith("/"),
});
export type HostRunScope = z.infer<typeof HostRunScopeSchema>;
