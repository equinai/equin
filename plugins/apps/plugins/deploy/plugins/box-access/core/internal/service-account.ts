/** Shell single-quote one value. */
function sq(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

/** An account equin's installers create for a program, never for a person. */
export interface ServiceAccount {
  /** The Linux user name. */
  name: string;
  /** Its home; `create: false` names one without making it. */
  home: { path: string; create: boolean };
  shell: string;
  /**
   * How it is reached: `ssh-key` logs in with a key alone (no password, and
   * not locked: sshd refuses a locked account's keys too); `none` never logs
   * in (a unit or sudo runs as it).
   */
  login: "ssh-key" | "none";
}

/**
 * The ONE way an installer creates an account on a box, as bash run by root
 * (idempotent; needs nothing in scope). Enforced by the
 * `box-access:service-account` check.
 *
 * A service account has **no service manager of its own**: its
 * `user@<uid>.service` is masked. logind starts that unit (`systemd --user`)
 * at every login, SSH included, and it starts whatever the machine's packages
 * enable for every user. On a desktop that is PipeWire, WirePlumber and the
 * XDG portals: 32 tasks measured on ms-a2 (2026-12-22), out of the 64
 * `equin-inspect` may have, so its commands failed to fork. Nothing equin runs
 * as these accounts uses a user manager. logind lets the login through without
 * it, still in `user-<uid>.slice`, where the account's limits hold.
 *
 * Never for a person's account, nor for one that runs equin itself: its
 * gateway is a `systemctl --user` service.
 */
export function serviceAccountSh(account: ServiceAccount): string {
  if (!/^[a-z][a-z0-9-]{0,31}$/.test(account.name))
    throw new Error(
      `serviceAccountSh: ${JSON.stringify(account.name)} is not a Linux user name`,
    );
  const name = account.name;
  const create = account.home.create ? "--create-home" : "--no-create-home";
  const password =
    account.login === "ssh-key"
      ? `# '*' = no password, not locked ('!'): a locked account is refused key logins too.
if [ "$(getent shadow ${name} | cut -d: -f2)" != '*' ]; then
  usermod -p '*' ${name}
  echo "[~] ${name}: no password"
fi
`
      : "";
  return `if id -u ${name} >/dev/null 2>&1; then
  echo "[=] ${name} exists"
else
  useradd --system ${create} --home-dir ${sq(account.home.path)} --shell ${sq(account.shell)} ${name}
  echo "[+] created ${name}"
fi
${password}# No service manager of its own (systemd --user): a login would start every
# service this machine's packages enable for its users.
SERVICE_MANAGER="user@$(id -u ${name}).service"
if [ "$(readlink "/etc/systemd/system/$SERVICE_MANAGER" 2>/dev/null)" = /dev/null ]; then
  echo "[=] ${name}: no service manager"
else
  systemctl mask --quiet "$SERVICE_MANAGER"
  echo "[~] ${name}: no service manager (masked $SERVICE_MANAGER)"
fi
# Masking leaves a running one running.
if systemctl is-active --quiet "$SERVICE_MANAGER"; then
  systemctl stop "$SERVICE_MANAGER"
  echo "[~] ${name}: stopped $SERVICE_MANAGER"
fi
`;
}
