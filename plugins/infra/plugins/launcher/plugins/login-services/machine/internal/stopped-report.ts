import { z } from "zod";
import { ReportKind, type ReportRow } from "@plugins/reports/server";
import { recordReport } from "@plugins/reports/plugins/engine/server";

const KIND = "login-service-stopped";

const LoginServiceStoppedSchema = z.object({
  /** The declared id (the launchd label / systemd unit name). */
  serviceId: z.string(),
  owner: z.string(),
  /** The dependency it runs, and the build of it that stopped. */
  depId: z.string(),
  identity: z.string(),
  manager: z.string(),
  /** `stoppedFacts`: the pid seen, the manager's state now, its last exit. */
  facts: z.array(z.string()),
  /** The last lines it printed. */
  output: z.array(z.string()),
});
type LoginServiceStopped = z.infer<typeof LoginServiceStoppedSchema>;

/**
 * `login-service-stopped`: **main reloaded a login service onto its new build,
 * and it stopped by itself within seconds** — so it was turned off and its
 * definition removed (`reconcileLoginService`'s settle), rather than left
 * crash-looping under its manager with nobody told. It no longer follows main
 * until `./equin start` adds it again. One fingerprint per service and build:
 * the same build stopping again is the same problem; a new build is news.
 */
export const loginServiceStoppedKind = ReportKind({
  kind: KIND,
  schema: LoginServiceStoppedSchema,
  fingerprint: (d: LoginServiceStopped) =>
    `login-service-stopped:${d.serviceId}:${d.identity}`,
  meta: {
    tag: "[login-service]",
    notif: "A login service stopped right after main's build restarted it",
    variant: "error",
    category: "error",
  },
  renderTask: (row: ReportRow) => {
    const d = LoginServiceStoppedSchema.parse(row.data);
    return {
      title: `[login-service] ${d.serviceId} stopped right after main restarted it on build ${d.identity}`,
      description: [
        `Main's backend reloaded \`${d.serviceId}\` (owner \`${d.owner}\`) onto ` +
          `main's build of \`${d.depId}\` (identity \`${d.identity}\`) under ` +
          `${d.manager}, and the process was gone within the settle window. ` +
          "It was turned off and its definition removed, so it is not " +
          "relaunched over and over; it stays off — and no longer follows " +
          "main — until `./equin start` adds it again.",
        "",
        "**Manager facts:**",
        ...d.facts.map((f) => `- ${f}`),
        "",
        "**Last lines it printed:**",
        "```",
        ...(d.output.length > 0 ? d.output : ["(no output)"]),
        "```",
        "",
        "**What to look at:** what changed in that dependency's sources in " +
          "the push that built it. Try it with `./equin start --only " +
          `${d.serviceId}\` once fixed.`,
        "",
        `**Occurrences:** ${row.count}`,
        `**Worktree:** ${row.worktree}`,
        `**First seen:** ${row.firstSeenAt.toISOString()}`,
        `**Last seen:** ${row.lastSeenAt.toISOString()}`,
      ].join("\n"),
    };
  },
});

/** File a {@link loginServiceStoppedKind} report. */
export async function reportLoginServiceStopped(
  d: LoginServiceStopped,
): Promise<void> {
  await recordReport({
    kind: KIND,
    source: "server-caught",
    message: `${d.serviceId} (${d.owner}) stopped within seconds of main reloading it onto build ${d.identity} of ${d.depId}; turned off`,
    data: d,
  });
}
