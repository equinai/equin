import { eq } from "drizzle-orm";
import { db } from "@plugins/database/server";
import { sshRun } from "@plugins/infra/plugins/ssh/server";
import { recordReport } from "@plugins/reports/plugins/engine/server";
import { _deployServers } from "@plugins/apps/plugins/deploy/plugins/servers/server";
import { _deployDeployments } from "@plugins/apps/plugins/deploy/plugins/deployments/server";
import { deployServerIdKind } from "@plugins/apps/plugins/deploy/plugins/servers/core";
import { serverHealth } from "@plugins/apps/plugins/deploy/plugins/health/server";
import {
  INSPECT_ACCOUNT,
  INSPECT_LIMITS,
  encodeInspectRequest,
  splitInspectStderr,
} from "@plugins/apps/plugins/deploy/plugins/box-access/core";
import { readInspectKey } from "@plugins/apps/plugins/deploy/plugins/box-access/server";
import {
  standInServerIds,
  withBoxSshSession,
} from "@plugins/apps/plugins/deploy/plugins/host-query/server";
import {
  BOX_OS_PROBE_COMMAND,
  BOX_OS_REPORT_KIND,
  BoxOsProbeParseError,
  boxOsProblems,
  boxOsReportSummary,
  nextFailing,
  nextSince,
  parseBoxOsProbe,
  type BoxOsRead,
  type BoxOsReportPayload,
  type BoxOsScope,
} from "../../core";
import { boxOs } from "./tables";

/**
 * The attribution the probe's commands carry in the box's audit (the site's
 * Agent access tab): this computer's OS check, not an agent.
 */
export const BOX_OS_ATTRIBUTION = "deploy-app-os-check";

type Unreadable = Extract<BoxOsRead, { kind: "unreadable" }>;
const unreadable = (
  reason: Unreadable["reason"],
  message: string,
  sshFailure: Unreadable["sshFailure"] = null,
): Unreadable => ({ kind: "unreadable", reason, sshFailure, message });

type ServerRow = typeof _deployServers.$inferSelect;

/**
 * What equin installed on a server's box, from the registry: a box any site
 * deploys to is converged; one with none has box access only (`./equin box
 * enroll`).
 */
async function serverScope(serverId: string): Promise<BoxOsScope> {
  const [site] = await db
    .select({ id: _deployDeployments.id })
    .from(_deployDeployments)
    .where(eq(_deployDeployments.serverId, serverId))
    .limit(1);
  return site === undefined ? "no-site" : "hosts-site";
}

/**
 * Read one server's OS over SSH as `equin-inspect`, with the server's inspect
 * key and its pinned host key — the read-only account agents investigate
 * with, never the deploy key. One audited command. Every state the user fixes
 * elsewhere is a typed `unreadable` answer.
 */
async function readServerOs(
  server: ServerRow,
  scope: BoxOsScope,
): Promise<BoxOsRead> {
  // Who installs box access: a deploy of a site, else the user's enroll.
  const enroll = `\`./equin box enroll ${server.name}\``;
  const health = await serverHealth.get(server.id);
  if (health?.hostKeyLine == null) {
    return unreadable(
      "host-unpinned",
      scope === "hosts-site"
        ? `No pinned SSH host key yet: run "Verify connection" on server "${server.name}".`
        : `No pinned SSH host key yet: ${enroll} pins it.`,
    );
  }
  const key = await readInspectKey(server.id);
  if (key.kind === "missing") {
    return unreadable(
      "no-inspect-key",
      scope === "hosts-site"
        ? `No inspect key yet: the next deploy of a site on "${server.name}" installs it.`
        : `No inspect key yet: ${enroll} installs it.`,
    );
  }
  const result = await withBoxSshSession(() =>
    sshRun(
      {
        host: server.host,
        port: server.port,
        user: INSPECT_ACCOUNT,
        privateKey: key.privateKey,
        hostKey: { mode: "pinned", knownHostsLine: health.hostKeyLine! },
        // The box kills the command at its own limit; this only bounds a hang.
        timeoutMs: (INSPECT_LIMITS.timeoutSec + 30) * 1000,
      },
      [
        encodeInspectRequest({
          conversationId: BOX_OS_ATTRIBUTION,
          command: BOX_OS_PROBE_COMMAND,
        }),
      ],
    ),
  );
  if (!result.ok) {
    return unreadable(
      "ssh-failed",
      result.kind === "auth"
        ? `${INSPECT_ACCOUNT} on "${server.name}" does not accept the inspect key yet: ${scope === "hosts-site" ? "the next deploy installs it" : `${enroll} installs it`}.`
        : `SSH to "${server.name}" as ${INSPECT_ACCOUNT} failed: ${result.message}`,
      result.kind,
    );
  }
  const split = splitInspectStderr(result.stderr);
  if (split.exitCode === null) {
    return unreadable(
      "probe-failed",
      `The box answered without its exit trailer, so the probe may not have run: ${result.stderr.slice(0, 500)}`,
    );
  }
  try {
    return { kind: "read", facts: parseBoxOsProbe(result.stdout), scope };
  } catch (err) {
    if (err instanceof BoxOsProbeParseError) {
      return unreadable(
        "probe-failed",
        `${err.message} (exit ${split.exitCode}${split.stderr.trim() ? `: ${split.stderr.trim().slice(0, 300)}` : ""})`,
      );
    }
    throw err;
  }
}

/**
 * Probe one server and record the outcome: the row (with the first-seen times
 * carried over) and a report for every problem past its grace. A stand-in
 * server (a demo's) is recorded as such: it has no box.
 */
export async function checkServerOs(
  serverId: string,
): Promise<"checked" | "not-found"> {
  const [server] = await db
    .select()
    .from(_deployServers)
    .where(eq(_deployServers.id, deployServerIdKind.key(serverId)));
  if (!server) return "not-found";

  const scope = await serverScope(server.id);
  const read: BoxOsRead = (await standInServerIds()).has(server.id)
    ? unreadable(
        "stand-in",
        `Server "${server.name}" stands in for a demo: it has no box.`,
      )
    : await readServerOs(server, scope);

  const now = new Date();
  const prev = await boxOs.get(server.id);
  const prevSince = prev
    ? {
        securitySeen: prev.securitySeen,
        caddySince: prev.caddySince?.getTime() ?? null,
      }
    : null;
  // An unreadable probe keeps what was first seen: it says nothing either way.
  const since =
    read.kind === "read"
      ? nextSince(read.facts, prevSince, now.getTime())
      : (prevSince ?? { securitySeen: {}, caddySince: null });

  await boxOs.upsert(server.id, {
    checkedAt: now,
    read,
    failing: nextFailing(read, prev ?? null, now.getTime()),
    securitySeen: since.securitySeen,
    caddySince: since.caddySince === null ? null : new Date(since.caddySince),
  });

  if (read.kind === "read") {
    for (const problem of boxOsProblems(
      read.facts,
      since,
      now.getTime(),
      read.scope,
    )) {
      if (problem.level === "ok" || problem.level === "info") continue;
      // A release ending in months is a plan, shown on the row; reported
      // only once urgent, so the bell does not ring for half a year.
      if (problem.kind === "support-ending" && problem.level !== "critical")
        continue;
      const data: BoxOsReportPayload = {
        serverId: server.id,
        serverName: server.name,
        problem: problem.kind,
        level: problem.level,
        text: problem.text,
        os: read.facts.os.prettyName,
        kernel: read.facts.kernel,
        scope: read.scope,
      };
      await recordReport({
        kind: BOX_OS_REPORT_KIND,
        source: "server-box-os",
        message: boxOsReportSummary(data),
        data,
      });
    }
  }
  return "checked";
}

/**
 * Every registered server, one after another (a handful of boxes). One
 * server's failure never skips the rest: each is checked, then the run fails
 * naming every server that threw.
 */
export async function checkAllServersOs(): Promise<void> {
  const servers = await db
    .select({ id: _deployServers.id, name: _deployServers.name })
    .from(_deployServers);
  const failures: string[] = [];
  for (const { id, name } of servers) {
    try {
      await checkServerOs(id);
    } catch (err) {
      failures.push(
        `${name} (${id}): ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`,
      );
    }
  }
  if (failures.length > 0)
    throw new Error(
      `OS check failed on ${failures.length} server(s):\n${failures.join("\n")}`,
    );
}
