import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { HealthReport } from "@plugins/shell/plugins/health-report/web";
import { BoxOsDetail, useBoxOsRows } from "./components/os-row";

export default {
  description:
    "The health report's server OS rows: one per registered server (\"<server> · OS\"), from its last probe — a pending reboot judged against the box's weekly reboot window — critical once the window fired (2 h ago or more) without the box rebooting, info while the window that fired waits on apt or a deploy, ok (its date said) while the window is scheduled and has not had its turn, and with no scheduled window critical over 30 days and attention over 8, saying why nothing will reboot it; critical for a release within 30 days of (or past) the end of standard support; attention for security updates waiting 2 days, apt's lists 2 days stale, Caddy behind a week, standard support ending within 180 days or updates unreadable; ok while each is still in its grace (said in the summary: the box's own daily or weekly cycle clears it, and a box gets security updates most days, so anything louder would keep the dot off green for good); ok when the box is up to date (other updates waiting named in the summary); a failed check keeps the last reading's verdict and says its age, then, once none has answered for a day, attention (critical if the reading was); with no reading ever, unknown in plain words; the raw answer only in the detail's folded Technical details; not-applicable when never checked here (only main runs the check, so a worktree's or a demo's dot never greys for it); a reading over a day old keeps its verdict and says its age; absent for a demo's stand-in. A server no site deploys to (box access only, `./equin box enroll`; the scope is stored with each probe) is not judged by what only a deploy installs: no Caddy-behind, a pending reboot judged by its age alone and saying nothing of equin's reboots it, its unreadable states naming enroll. Expanded: every fact the probe read (the reboot window's next and last firing, and the last apt session's installs, included), Check now, and Maintain now — after a confirm naming the downtime, the server's own maintenance as a deploy run (the maintain verb on its oldest site: apt's daily units, the reboot window, the site's health gate), blocked while any run holds the server, its deploy-channel tail while it runs and its outcome (a failure in the CLI's words) after; the facts are re-read when it ends.",
  contributions: [
    HealthReport.Row({
      kind: "set",
      id: "box-os",
      title: "Server OS",
      useRows: useBoxOsRows,
      component: BoxOsDetail,
    }),
  ],
} satisfies PluginDefinition;
