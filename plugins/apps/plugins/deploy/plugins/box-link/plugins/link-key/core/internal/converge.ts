import { TUNNEL_REMOTE_HOST } from "@plugins/infra/plugins/ssh/core";
import { serviceAccountSh } from "@plugins/apps/plugins/deploy/plugins/box-access/core";
import { LINK_ACCOUNT, LINK_SHELL } from "./constants";

/**
 * The one port the link key's `permitlisten` names: privileged, so the
 * unprivileged link account can never bind it — no remote forward at all.
 */
export const NO_LISTEN_PORT = 1;

/** Shell single-quote one value. */
function sq(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

/**
 * The ports one server's link key may forward to: every deployment's loopback
 * port on that server, each once, in order (so the line is the same bytes for
 * the same set and `put` leaves it alone). Throws on an empty set or a value
 * that is not a TCP port: a key line permitting nothing, or something else,
 * is a caller bug.
 */
export function linkPorts(loopbackPorts: readonly number[]): number[] {
  if (loopbackPorts.length === 0) {
    throw new Error(
      "linkPorts: a server converged for a deployment has at least that deployment's port",
    );
  }
  for (const p of loopbackPorts) {
    if (!Number.isInteger(p) || p < 1 || p > 65_535) {
      throw new Error(`linkPorts: ${String(p)} is not a TCP port`);
    }
  }
  return [...new Set(loopbackPorts)].sort((a, b) => a - b);
}

/**
 * The link key's `authorized_keys` line:
 *
 * - `restrict` — no forwarding, no PTY, no agent / X11, no user rc;
 * - `port-forwarding` — local forwards back on, and only those;
 * - one `permitopen="127.0.0.1:<port>"` per deployment on the server — never
 *   a wildcard: no other loopback service (sshd, Postgres, another tool) is
 *   reachable. sshd does no name lookup, so the literal is the tunnel's own
 *   remote host (`TUNNEL_REMOTE_HOST`);
 * - `permitlisten="127.0.0.1:1"` — `port-forwarding` re-enables REMOTE
 *   forwards too, and `permitopen` limits only local ones: without this the
 *   key could bind any unprivileged port on the box's loopback (a site's port,
 *   during its restart). Port 1 is privileged, so the unprivileged account
 *   can never bind it: no remote forward succeeds (OpenSSH >= 7.8);
 * - `command="/bin/false"` — a session that asks for a command (or a shell)
 *   runs nothing, through the account's nologin shell.
 */
export function linkKeyLine(
  publicKey: string,
  loopbackPorts: readonly number[],
): string {
  if (!/^ssh-ed25519 [A-Za-z0-9+/=]+( [^\n"]*)?$/.test(publicKey)) {
    throw new Error(
      "linkKeyLine: the link public key is not one ssh-ed25519 line",
    );
  }
  const permits = linkPorts(loopbackPorts)
    .map((p) => `permitopen="${TUNNEL_REMOTE_HOST}:${String(p)}"`)
    .join(",");
  return `restrict,port-forwarding,${permits},permitlisten="${TUNNEL_REMOTE_HOST}:${String(NO_LISTEN_PORT)}",command="/bin/false" ${publicKey}`;
}

/**
 * The converge step installing the link account for one server. Runs as root
 * inside converge's script: it needs `put` / `staged` (converge's
 * PUT_HELPER_SH) in scope. Idempotent like every converge step: the account
 * is created once, its shell, password and home are re-asserted, and the key
 * line lands through `put` (content-compared).
 *
 * `loopbackPorts` is every deployment's port on this server, so converging
 * any one site keeps the others' forwards permitted.
 */
export function linkAccessConvergeSh(opts: {
  /** The link key's public line (`ensureLinkPublicKey`). */
  publicKey: string;
  loopbackPorts: readonly number[];
}): string {
  const keyLine = linkKeyLine(opts.publicKey, opts.loopbackPorts);
  return `# ── 14. The link account (apps/deploy/box-link/link-key): ${LINK_ACCOUNT}, what
#       this computer's box link and host-only reads log in as. Its key only
#       forwards to the loopback ports of this server's deployments; it runs no
#       command and has no shell. Checked from the computer after this script
#       (a forward to each port opens; a command, and a forward to any other
#       port, are refused).
LINK_USER=${sq(LINK_ACCOUNT)}
LINK_HOME="/home/$LINK_USER"
cd /
${serviceAccountSh({
  name: LINK_ACCOUNT,
  home: { path: `/home/${LINK_ACCOUNT}`, create: false },
  shell: LINK_SHELL,
  login: "ssh-key",
})}if [ "$(getent passwd "$LINK_USER" | cut -d: -f7)" != ${sq(LINK_SHELL)} ]; then
  usermod -s ${sq(LINK_SHELL)} "$LINK_USER"
  echo "[~] $LINK_USER: shell ${LINK_SHELL}"
fi
# The home and everything in it are root's (sshd's StrictModes accepts a
# root-owned home): the account can write nothing, so its key line is the
# only one sshd ever reads for it.
install -d -m 755 -o root -g root "$LINK_HOME"
find "$LINK_HOME" -mindepth 1 -maxdepth 1 ! -user root -exec chown -R root:root {} + -exec chmod -R go-w {} +
install -d -m 755 -o root -g root "$LINK_HOME/.ssh"
printf '%s\\n' ${sq(keyLine)} > "$(staged "$LINK_HOME/.ssh/authorized_keys")"
if put "$LINK_HOME/.ssh/authorized_keys" 644 root:root; then
  echo "[~] wrote $LINK_USER's authorized key (ports ${linkPorts(opts.loopbackPorts).join(" ")})"
else
  echo "[=] $LINK_USER's authorized key (ports ${linkPorts(opts.loopbackPorts).join(" ")})"
fi
`;
}
