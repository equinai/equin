/**
 * `./equin box enroll <name>` — give agents box access to a machine that
 * hosts no site (apps/deploy/box-access's **box base**: tier 1 read-only, and
 * tier 3 root inside a window the user signs). See `./index.ts`.
 * Design: `research/2026-12-18-global-box-access-for-a-machine-without-a-site.md`.
 *
 * Two ways in, one script (`boxBaseScript`):
 *
 * - **The user's terminal** (`--user`, from main's checkout): the first
 *   install. The script travels over the user's OWN `ssh` and runs under
 *   their OWN `sudo`: their key's passphrase and their password are typed
 *   into those two programs' prompts, on the terminal. This process never
 *   reads them, and no key of equin's can log in as that user afterwards.
 *   No deploy key is minted: this machine gets no standing root login.
 * - **An open tier-3 window** (no `--user`): an agent re-runs the same
 *   install later (new approvers snapshot, a newer gate), as root through
 *   the window the user approved for it.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { CliAction } from "@plugins/framework/plugins/cli/core";
import { MAIN_WORKTREE_NAME } from "@plugins/infra/plugins/namespace/core";
import { openShortLivedClient } from "@plugins/database/plugins/admin/server";
import {
  spawnCaptured,
  spawnPassthrough,
} from "@plugins/infra/plugins/spawn/core";
import { sshRun } from "@plugins/infra/plugins/ssh/server";
import { platformTagFromUname } from "@plugins/release/core";
import {
  _deployServers,
  derivePublicKey,
} from "@plugins/apps/plugins/deploy/plugins/servers/server";
import { deployServerIdKind } from "@plugins/apps/plugins/deploy/plugins/servers/core";
import { serverHealth } from "@plugins/apps/plugins/deploy/plugins/health/server";
import { BOX_DEPLOY_LOCK } from "@plugins/apps/plugins/deploy/plugins/box-os/core";
import {
  BOX_BASE_SUMMARY,
  INSPECT_ACCOUNT,
  INSPECT_EXIT_TRAILER,
  NO_WINDOW,
  boxBaseScript,
  encodeInspectRequest,
  splitInspectStderr,
} from "@plugins/apps/plugins/deploy/plugins/box-access/core";
import {
  ensureTierPublicKey,
  readTierKey,
  tierKeyComment,
} from "@plugins/apps/plugins/deploy/plugins/box-access/server";
import {
  listApprovers,
  listDeliverableApproverChanges,
} from "@plugins/auth/plugins/privileged-access/server";
import type { BoxEnrollOptions } from "./index";
import { createHash } from "node:crypto";
import { pinnedHostLines } from "./internal/known-hosts";
import {
  asCli,
  BoxRefusal,
  emit,
  provideCheckoutSecrets,
  runOnBox,
} from "./internal/session";

type ServerRow = typeof _deployServers.$inferSelect;

/** Local `ssh` / `scp` / `ssh-keygen` calls that prompt nobody: bounded. */
const LOCAL_TOOL_MS = 30_000;

/** Shell single-quote one value. */
function sq(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

async function withMainDb<T>(
  fn: (db: NodePgDatabase) => Promise<T>,
): Promise<T> {
  const pool = await openShortLivedClient("durable", MAIN_WORKTREE_NAME);
  try {
    return await fn(drizzle(pool));
  } finally {
    await pool.end();
  }
}

/**
 * A server that deploys (it holds a deploy key) is converge's: every deploy
 * installs its box access together with its sites' parts (the database
 * helper's sudoers line, the tier-2 accounts), and "Verify connection" owns
 * its health row and host-key pin. Enrolling it would overwrite both.
 */
function refuseDeployServer(server: ServerRow): void {
  if (server.sshPublicKey !== null)
    throw new BoxRefusal(
      `"${server.name}" is a deploy server (it holds a deploy key): its box access is installed by every deploy of its sites, and its host key is pinned by "Verify connection" in the Deploy app. \`box enroll\` is for a machine that hosts no site.`,
    );
}

/** A registry name a person types and a shell line carries: no surprises. */
const SERVER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/;
const SSH_USER_RE = /^[a-z_][a-z0-9_-]{0,31}$/;
const SSH_HOST_RE = /^[A-Za-z0-9][A-Za-z0-9.:_-]{0,252}$/;

function parsePort(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new BoxRefusal(`--port is a TCP port (1-65535), not ${raw}`);
  return port;
}

/**
 * Main's approvers and the unexpired changes main applied, in ONE snapshot
 * (as converge reads them): the script writes the file from the approvers and
 * marks each of those changes as taken on the box.
 */
async function readApproverState(db: NodePgDatabase) {
  return db.transaction(
    async (tx) => ({
      approvers: await listApprovers(tx),
      changes: await listDeliverableApproverChanges(tx, new Date()),
    }),
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

/** The base script for `server`, from main's approvers and the two tier keys' public halves. */
async function baseScriptFor(
  server: ServerRow,
  keys: { inspectPublicKey: string; rootOpPublicKey: string },
): Promise<string> {
  const state = await withMainDb(readApproverState);
  if (!state.approvers.some((a) => a.role === "primary"))
    throw new BoxRefusal(
      "main holds no approving passkey yet, so the gate this installs could never open a window. Make one first: Settings → Privileged access on main (the first Approve of any request makes it).",
    );
  return boxBaseScript({
    serverId: server.id,
    serverName: server.name,
    inspectPublicKey: keys.inspectPublicKey,
    rootOpPublicKey: keys.rootOpPublicKey,
    rootOpComment: tierKeyComment(3, server.id),
    approvers: state.approvers,
    consumedApproverChanges: state.changes.map((c) => ({
      nonce: c.nonce,
      issuedAt: Math.floor(c.issuedAt.getTime() / 1000),
    })),
    sshPort: server.port,
  });
}

// ── The window path: an agent re-runs the install as root ──────────────────

async function enrollThroughWindow(name: string): Promise<never> {
  const server = await withMainDb(async (db) => {
    const rows = await db
      .select()
      .from(_deployServers)
      .where(eq(_deployServers.name, name));
    return rows.length === 1 ? rows[0]! : null;
  });
  if (server === null)
    throw new BoxRefusal(
      `no server named "${name}" is registered. The first enrollment is the user's, from their own terminal: ./equin box enroll ${name} --host <address> --user <their login>`,
    );
  refuseDeployServer(server);
  await provideCheckoutSecrets();
  const [inspect, rootOp] = await Promise.all([
    readTierKey(1, server.id),
    readTierKey(3, server.id),
  ]);
  if (inspect.kind === "missing" || rootOp.kind === "missing")
    throw new BoxRefusal(
      `server "${server.name}" has no box-access keys yet: it was never enrolled. The first enrollment is the user's, from their own terminal: ./equin box enroll ${server.name} --host ${server.host} --user <their login>`,
    );
  const script = await baseScriptFor(server, {
    inspectPublicKey: await derivePublicKey(
      inspect.privateKey,
      tierKeyComment(1, server.id),
    ),
    rootOpPublicKey: await derivePublicKey(
      rootOp.privateKey,
      tierKeyComment(3, server.id),
    ),
  });
  // The script arrives on stdin and runs from a root-owned temp file, under
  // the box's deploy lock, inside the caller's open tier-3 window. The gate
  // journals the command, not its stdin: the command carries the script's
  // sha256 and refuses any other bytes, so the journal entry names exactly
  // which script ran (regenerable from main's code and approvers).
  const sha = createHash("sha256").update(script).digest("hex");
  process.stderr.write(
    `box enroll: running the box base (sha256 ${sha}) on ${server.name} inside your tier-3 window\n`,
  );
  return emit(
    await runOnBox({
      site: undefined,
      server: server.id,
      tier: 3,
      command: () =>
        `f="$(mktemp)" && trap 'rm -f "$f"' EXIT && cat >"$f" && printf '%s  %s\\n' ${sha} "$f" | sha256sum -c --quiet && flock -o ${sq(BOX_DEPLOY_LOCK)} bash "$f"`,
      stdin: script,
    }),
    undefined,
  );
}

// ── The terminal path: the user's own ssh and sudo ─────────────────────────

/**
 * The host's keys as the user's own `known_hosts` holds them, rewritten as
 * plain (unhashed) lines for `hostSpec`; empty when it holds none.
 */
async function knownHostLines(hostSpec: string): Promise<string[]> {
  const found = await spawnCaptured(
    // No -f: ssh-keygen reads the user's own ~/.ssh/known_hosts.
    ["ssh-keygen", "-F", hostSpec],
    { timeoutMs: LOCAL_TOOL_MS },
  );
  // Exit 1: not found (or no file): no line.
  return pinnedHostLines(found.stdout, hostSpec);
}

async function enrollFromTerminal(
  name: string,
  opts: BoxEnrollOptions & { user: string },
): Promise<never> {
  if (!SERVER_NAME_RE.test(name))
    throw new BoxRefusal(
      `"${name}" is not a server name this accepts (letters, digits, . _ -, at most 63)`,
    );
  if (!SSH_USER_RE.test(opts.user))
    throw new BoxRefusal(`--user "${opts.user}" is not a Linux login name`);
  if (opts.host !== undefined && !SSH_HOST_RE.test(opts.host))
    throw new BoxRefusal(`--host "${opts.host}" is not a host name or address`);
  const port = parsePort(opts.port);
  if (!process.stdin.isTTY || !process.stderr.isTTY)
    throw new BoxRefusal(
      "enrolling a machine asks for your SSH key's passphrase and your sudo password, typed into ssh's and sudo's own prompts: run it yourself, in a terminal. (An agent never runs this form. Inside an open tier-3 window, `./equin box enroll <name>` without --user re-runs the install.)",
    );
  // The tier keys are machine-scoped secrets only main mints (as converge
  // does), and the servers registry is main's.
  const namespace = await provideCheckoutSecrets();
  if (namespace !== MAIN_WORKTREE_NAME)
    throw new BoxRefusal(
      `run this from main's checkout, not ${namespace}: it registers the server and mints its box-access keys, which are main's to write.`,
    );

  // ── 1. The registry row. No deploy key: this machine gets no standing root login.
  const server = await withMainDb(async (db) => {
    const rows = await db
      .select()
      .from(_deployServers)
      .where(eq(_deployServers.name, name));
    if (rows.length > 1)
      throw new BoxRefusal(
        `${rows.length} servers are named "${name}" (${rows.map((r) => r.id).join(", ")}): rename one in the Deploy app first.`,
      );
    const existing = rows[0];
    if (existing === undefined) {
      if (opts.host === undefined)
        throw new BoxRefusal(
          `no server named "${name}" yet: pass --host <address> to register it.`,
        );
      const [created] = await db
        .insert(_deployServers)
        .values({
          id: deployServerIdKind.mint(),
          name,
          host: opts.host,
          port: port ?? 22,
          sshUser: opts.user,
          // Recorded at registration, before the install runs: from here on
          // the registry refuses a deploy key for this machine (the Deploy
          // app shows its Box access section instead of the key flow), even
          // if this install stops halfway and is re-run.
          boxEnrolledAt: new Date(),
        })
        .returning();
      if (!created)
        throw new Error("box enroll: the server row was not written");
      console.error(`[+] registered ${name} (${created.id})`);
      return created;
    }
    refuseDeployServer(existing);
    const host = opts.host ?? existing.host;
    const wantPort = port ?? existing.port;
    if (
      host === existing.host &&
      wantPort === existing.port &&
      existing.boxEnrolledAt !== null
    )
      return existing;
    const [updated] = await db
      .update(_deployServers)
      .set({
        host,
        port: wantPort,
        sshUser: opts.user,
        // A server registered in the Deploy app with no key, enrolled now;
        // a re-enrollment keeps its first date.
        boxEnrolledAt: existing.boxEnrolledAt ?? new Date(),
      })
      .where(eq(_deployServers.id, existing.id))
      .returning();
    if (!updated) throw new Error("box enroll: the server row was not updated");
    console.error(
      host === existing.host && wantPort === existing.port
        ? `[~] ${name}: recorded as enrolled for box access`
        : `[~] ${name}: ${existing.host}:${existing.port} → ${host}:${wantPort}`,
    );
    return updated;
  });

  // ── 2. The keys (minted on first use, as converge mints them) and the script.
  const script = await baseScriptFor(server, {
    inspectPublicKey: await ensureTierPublicKey(1, server.id),
    rootOpPublicKey: await ensureTierPublicKey(3, server.id),
  });

  const dir = await mkdtemp(join(tmpdir(), "equin-enroll-"));
  try {
    const local = join(dir, "box-base.sh");
    await writeFile(local, script, { mode: 0o600 });
    const remoteName = `.equin-box-base-${server.id}.sh`;
    const dest = `${opts.user}@${server.host}`;
    // One connection for both steps (the passphrase is asked once), closed at
    // the end. Otherwise the user's own ssh: their config, keys, agent and
    // known_hosts, so their ssh is what judges the host's key.
    const control = [
      "-o",
      "ControlMaster=auto",
      "-o",
      `ControlPath=${join(dir, "c")}`,
      "-o",
      "ControlPersist=120",
    ];
    console.error(
      `\nThis installs agent access on ${server.name} (${dest}, port ${server.port}):`,
    );
    for (const line of BOX_BASE_SUMMARY) console.error(`  - ${line}`);
    console.error(
      `  No key of equin's can log in as ${opts.user}, and no deploy key is made.`,
    );
    console.error(`The script it runs, to read first if you like: ${local}`);
    console.error(
      `\nssh and sudo now ask for your key's passphrase and your password themselves; equin reads neither.\n`,
    );

    const copied = await spawnPassthrough(
      [
        "scp",
        "-q",
        ...control,
        "-P",
        String(server.port),
        local,
        `${dest}:${remoteName}`,
      ],
      { stdin: "inherit" },
    );
    if (copied.exitCode !== 0)
      throw new BoxRefusal(
        `could not copy the script to ${dest} (scp exited ${copied.exitCode}, its own message is above). Nothing was changed on ${server.name}.`,
      );
    try {
      const ran = await spawnPassthrough(
        [
          "ssh",
          "-t",
          ...control,
          "-p",
          String(server.port),
          dest,
          // sudo asks on the terminal (-t). The script is removed either way.
          `sudo flock -o ${sq(BOX_DEPLOY_LOCK)} bash "$HOME"/${sq(remoteName)}; rc=$?; rm -f "$HOME"/${sq(remoteName)}; exit $rc`,
        ],
        { stdin: "inherit" },
      );
      if (ran.exitCode !== 0)
        throw new BoxRefusal(
          `the install on ${server.name} did not finish (exit ${ran.exitCode}); its last lines above say what did not hold. If they end with "enroll: nothing was changed on this machine", it refused before writing anything. Otherwise the install had started: the line before the exit ("[!!] …", "enroll: …" or "converge: …") names the step or the denial that failed, and what was written stays (the accounts, the scripts; a self-test failure does not undo them). Fix what it names and run this again: every step is safe to repeat.`,
        );
    } finally {
      // The shared connection goes with the command. `-O exit` answers
      // non-zero when it already ended (ControlPersist ran out): a result.
      await spawnCaptured(
        ["ssh", ...control, "-p", String(server.port), "-O", "exit", dest],
        { timeoutMs: LOCAL_TOOL_MS },
      );
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }

  // ── 3. Pin the host key: the one YOUR ssh just accepted, from your known_hosts.
  const hostSpec =
    server.port === 22 ? server.host : `[${server.host}]:${server.port}`;
  const known = await knownHostLines(hostSpec);
  if (known.length === 0)
    console.error(
      `[warn] your ~/.ssh/known_hosts holds no key for ${hostSpec} (an ssh config with another known-hosts file or a HostKeyAlias?): pinning the key ${server.name} presents now, on first use, instead.`,
    );

  // ── 4. Tier 1 works: a real command through the read-only account.
  const inspectKey = await readTierKey(1, server.id);
  const rootKey = await readTierKey(3, server.id);
  if (inspectKey.kind === "missing" || rootKey.kind === "missing")
    throw new Error("box enroll: a tier key just minted reads as missing");
  const probe = await sshRun(
    {
      host: server.host,
      port: server.port,
      user: INSPECT_ACCOUNT,
      privateKey: inspectKey.privateKey,
      hostKey:
        known.length > 0
          ? { mode: "pinned", knownHostsLine: known.join("\n") }
          : { mode: "learn" },
      timeoutMs: 60_000,
    },
    [encodeInspectRequest({ conversationId: undefined, command: "uname -sm" })],
  );
  if (!probe.ok) {
    const why =
      probe.kind === "host-key-mismatch"
        ? ` The key ${server.name} presented to equin is not the one in your known_hosts: nothing was pinned.`
        : probe.kind === "auth"
          ? ` sshd refused ${INSPECT_ACCOUNT}'s key: check AllowUsers / AllowGroups in its sshd_config (the install warned if it saw one).`
          : "";
    throw new BoxRefusal(
      `the install ran, but tier 1 does not answer from this Mac (${probe.kind}): ${probe.message}.${why}\n${probe.stderr}`,
    );
  }
  const trailer = splitInspectStderr(probe.stderr, INSPECT_EXIT_TRAILER);
  if (trailer.exitCode !== 0)
    throw new BoxRefusal(
      `the install ran, but a read-only command (uname -sm) did not run as ${INSPECT_ACCOUNT} (exit ${trailer.exitCode ?? "unknown: no exit trailer"}):\n${probe.stderr}`,
    );
  const pinned = known.length > 0 ? known.join("\n") : probe.learnedHostKey;
  if (pinned === null)
    throw new Error("box enroll: ssh learned no host key on a first connect");
  const platform = platformTagFromUname(probe.stdout);
  const health = {
    ok: true,
    checkedAt: new Date(),
    failureKind: null,
    failureMessage: null,
    // The key this check connected with is the inspect key, not a deploy key
    // (the server has none): "verified for deploying" stays false.
    checkedPublicKey: null,
    hostKeyLine: pinned,
    platform: platform.ok ? platform.tag : null,
  };
  await withMainDb((db) =>
    db
      .insert(serverHealth.table)
      .values({ serverId: server.id, ...health })
      .onConflictDoUpdate({
        target: serverHealth.table.serverId,
        set: health,
      }),
  );
  console.error(
    `[ok] tier 1: ${probe.stdout.trim()} — read as ${INSPECT_ACCOUNT}; host key pinned (${known.length > 0 ? "from your known_hosts" : "on first use"})`,
  );

  // ── 5. Tier 3 refuses: root's key runs nothing without a signed window.
  const refusal = await sshRun(
    {
      host: server.host,
      port: server.port,
      user: "root",
      privateKey: rootKey.privateKey,
      hostKey: { mode: "pinned", knownHostsLine: pinned },
      timeoutMs: 60_000,
    },
    ["id -u"],
  );
  const said = refusal.stderr.includes(`${NO_WINDOW}:`);
  if (refusal.ok && !said)
    throw new BoxRefusal(
      `DANGER: root's key ran a command on ${server.name} with no window (it printed ${JSON.stringify(refusal.stdout.trim())}). The key line is not forced into window-shell. Remove the line ending "${tierKeyComment(3, server.id)}" from /root/.ssh/authorized_keys on ${server.name} now, and report this.`,
    );
  if (!said) {
    const why =
      !refusal.ok && refusal.kind === "auth"
        ? ` sshd refused root's key: it needs 'PermitRootLogin prohibit-password' or 'forced-commands-only' (and root in AllowUsers, if set). Tier 1 works; a root window will not until this is fixed, then run this again.`
        : "";
    throw new BoxRefusal(
      `tier 3 did not answer "${NO_WINDOW}" (${refusal.ok ? "ok" : refusal.kind}).${why}\n${refusal.stderr}`,
    );
  }
  console.error(
    `[ok] tier 3: refused without a window (${refusal.stderr.trim().split("\n")[0]})`,
  );
  console.error(
    `\n${server.name} is enrolled. Agents read it with: ./equin box run --server ${server.name} '<command>'\nA root command needs a window you approve with Touch ID each time (request_permission({ permission: "box.window", scope: { server: "${server.name}", tier: 3 }, reason })).`,
  );
  process.exit(0);
}

const run: CliAction<[string], BoxEnrollOptions> = (name, opts) =>
  asCli(() => {
    const user = opts.user;
    if (user !== undefined) return enrollFromTerminal(name, { ...opts, user });
    if (opts.host !== undefined || opts.port !== undefined)
      throw new BoxRefusal(
        "--host and --port register the machine, which is the user's own first enrollment: pass --user <login> too (in a terminal). Without --user this re-runs the install inside an open tier-3 window.",
      );
    return enrollThroughWindow(name);
  });

export default run;
