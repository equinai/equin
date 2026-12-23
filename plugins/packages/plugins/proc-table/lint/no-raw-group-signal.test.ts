import rule from "./no-raw-group-signal";
import { createRuleTester } from "@plugins/framework/plugins/tooling/plugins/lint/core/testing";

const ruleTester = createRuleTester();
const SERVER = "/repo/plugins/foo/server/internal/stop.ts";

ruleTester.run("no-raw-group-signal", rule, {
  valid: [
    { code: `signalProcessGroup(pgid, "SIGTERM");`, filename: SERVER },
    { code: `process.kill(pid, "SIGTERM");`, filename: SERVER },
    { code: `child.kill(-1);`, filename: SERVER },
  ],
  invalid: [
    {
      code: `process.kill(-pgid, "SIGTERM");`,
      filename: SERVER,
      errors: [{ messageId: "raw" }],
    },
    {
      code: `process.kill(-row.pid, signal);`,
      filename: SERVER,
      errors: [{ messageId: "raw" }],
    },
  ],
});
