import {
  INSPECT_ACCOUNT,
  INSPECT_COMMAND_ACCOUNT,
  INSPECT_DB_ROLE,
  INSPECT_EXIT_TRAILER,
  INSPECT_JOURNAL_ID,
  INSPECT_LIMITS,
  INSPECT_RUN_PATH,
  INSPECT_RUN_UNIT_PREFIX,
  INSPECT_SANDBOX_PATH,
  INSPECT_SHELL_PATH,
  INSPECT_SQL_PATH,
  BOX_ACCESS_LIB_DIR,
} from "./constants";
import { serviceAccountSh } from "./service-account";

/**
 * The box half of tier 1, as text converge installs. Design:
 * `research/2026-11-25-global-box-investigation-access.md` §1–§4, §6.
 *
 * Nothing here is a guard an agent could talk its way past: the account's Unix
 * permissions, its slice's `IPAddressDeny`, the one sudoers line and the
 * Postgres role are what refuse. The scripts only log, bound and route.
 */

/**
 * The read-only role's settings, in the order they are set: the order
 * `pg_db_role_setting` then holds them in, which `inspect-sql` compares against
 * to re-assert a drifted role.
 */
const ROLE_SETTINGS: readonly string[] = [
  "default_transaction_read_only=on",
  `statement_timeout=${INSPECT_LIMITS.statementTimeoutSec}s`,
  "client_connection_check_interval=5s",
  "temp_file_limit=64MB",
  "work_mem=16MB",
];

/** Shell single-quote one value. */
function sq(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

/** The command line `inspect-shell` runs under once it re-executed itself under `env -i`. */
const INSPECT_SHELL_ARGV = [
  "/bin/bash",
  "--noprofile",
  "--norc",
  INSPECT_SHELL_PATH,
] as const;

/**
 * bash defining `inspect_run_id <pid>` and `inspect_run_above <pid> <uid>`,
 * shared by `inspect-shell` and `inspect-sql` so both spell a run the same way.
 * `$PROC` is `/proc` on the box (a test points it at a fake tree).
 *
 * A run is one `inspect-shell` process: `<boot id>-<pid>-<start time>` (the
 * start time in clock ticks since boot, field 22 of `/proc/<pid>/stat`), unique
 * on the box. `inspect-sql` finds the run it belongs to by walking its
 * ancestors (never from its env or argv, which the command chooses) up to the
 * nearest `inspect-shell` the inspect account runs: a query can only ever name
 * the session it ran in, or none (a detached process, a probe outside a
 * session) — then `none`.
 *
 * `inspect_scope` is the process's cgroup, recorded beside the run: a process
 * the command detaches (`setsid`, `&` in a subshell) loses its ancestry but
 * stays in its login's `session-<n>.scope`, so the audit still pairs its
 * query with the session by scope.
 */
export function inspectRunSh(): string {
  return `inspect_run_id() { # <pid>
  local st rest f boot
  st="$(cat "$PROC/$1/stat" 2>/dev/null)" || return 1
  rest="\${st##*) }"
  read -r -a f <<<"$rest"
  [ "\${#f[@]}" -ge 20 ] || return 1
  boot="$(cat "$PROC/sys/kernel/random/boot_id" 2>/dev/null)" || return 1
  printf '%s-%s-%s' "$boot" "$1" "\${f[19]}"
}
inspect_scope() { # this process's cgroup (a login's session-<n>.scope), which no process of it can leave
  sed -n 's/^0:://p' "$PROC/self/cgroup" 2>/dev/null | head -n 1
}
inspect_run_of_unit() { # <inspect uid>: the run whose sandbox unit this process is in (only root names one)
  if [[ "$(inspect_scope)" =~ ^/user\\.slice/user-$1\\.slice/${INSPECT_RUN_UNIT_PREFIX}([0-9a-f-]+-[0-9]+-[0-9]+)\\.service$ ]]; then
    printf '%s' "\${BASH_REMATCH[1]}"
    return 0
  fi
  return 1
}
inspect_run_above() { # <pid> <inspect uid>
  local p="$1" i st rest f uid
  for ((i = 0; i < 64; i++)); do
    [[ "$p" =~ ^[0-9]+$ ]] && [ "$p" -gt 1 ] || break
    uid="$(awk '/^Uid:/ { print $2; exit }' "$PROC/$p/status" 2>/dev/null)" || break
    if [ "$uid" = "$2" ] && [ "$(tr '\\0' ' ' <"$PROC/$p/cmdline" 2>/dev/null)" = ${sq(`${INSPECT_SHELL_ARGV.join(" ")} `)} ]; then
      inspect_run_id "$p" && return 0
      break
    fi
    st="$(cat "$PROC/$p/stat" 2>/dev/null)" || break
    rest="\${st##*) }"
    read -r -a f <<<"$rest"
    p="\${f[1]-}"
  done
  printf none
}
`;
}

/**
 * The release Postgres a box runs: superuser, port (it names the socket
 * file), and where the launcher puts the socket — a `/tmp/sgs-*` dir minted per
 * boot (`infra/launcher` `bin/launch.ts`), inside the unit's `PrivateTmp`, so
 * reached through `/proc/<MainPID>/root`, which the run user (the same uid) may
 * traverse.
 */
export interface ReleasePostgres {
  superuser: string;
  port: number;
}

/** The largest base64 command `inspect-shell` passes on (one argv string is at most 128 KiB). */
const INSPECT_MAX_COMMAND_B64 = 120 * 1024;

/**
 * bash defining `journal <message> <phase> <extra fields>`: one audit entry of
 * the run, fields one per line (MESSAGE single-line). Needs `$run`, `$scope`,
 * `$conv`, `$sha` in scope. Fails loudly: a command whose start entry was not
 * written does not run.
 */
function inspectJournalSh(): string {
  return `journal() {
  logger --journald <<JOURNAL_EOF
SYSLOG_IDENTIFIER=${INSPECT_JOURNAL_ID}
PRIORITY=6
MESSAGE=$1
INSPECT_PHASE=$2
INSPECT_RUN=$run
INSPECT_SCOPE=$scope
INSPECT_CONVERSATION=$conv
INSPECT_COMMAND_SHA256=$sha
$3
JOURNAL_EOF
}`;
}

/**
 * `inspect-shell`: the inspect key's forced command, run as
 * {@link INSPECT_ACCOUNT}. Writes the start entry (refusing to run when it
 * cannot), then execs into `inspect-sandbox`, whose sandbox unit runs the
 * command ({@link inspectRunScript}).
 */
export function inspectShellScript(): string {
  return `#!/bin/bash
# GENERATED by \`./equin deploy converge\` (apps/deploy/box-access) — do NOT edit
# on the host; the next converge overwrites it.
#
# The forced command of the ${INSPECT_ACCOUNT} key: every SSH session of that key
# runs this, whatever the client asked for. It does not decide what is allowed
# (the account's permissions do); it records every command in journald
# (SYSLOG_IDENTIFIER=${INSPECT_JOURNAL_ID}) and bounds it.
set -uo pipefail

# Start from a clean environment: nothing the session inherited (an exported
# function shadowing logger or timeout) reaches the audit or the bounds.
if [ "\${INSPECT_SHELL_CLEAN_ENV-}" != 1 ]; then
  PATH=/usr/sbin:/usr/bin:/sbin:/bin
  exec env -i INSPECT_SHELL_CLEAN_ENV=1 PATH=/usr/sbin:/usr/bin:/sbin:/bin \\
    HOME="\${HOME-/}" USER="\${USER-}" LOGNAME="\${LOGNAME-}" LANG=C.UTF-8 \\
    SSH_ORIGINAL_COMMAND="\${SSH_ORIGINAL_COMMAND-}" \\
    ${INSPECT_SHELL_ARGV.map(sq).join(" ")}
fi
# The slice's IPAddressDeny and bounds hold only inside user-<uid>.slice (where
# pam_systemd places an SSH session). Anywhere else, refuse rather than run
# unbounded.
if ! grep -q "/user-$(id -u).slice/" /proc/self/cgroup; then
  echo "${INSPECT_JOURNAL_ID}: this session is not in user-$(id -u).slice, where the account's limits apply; refusing" >&2
  exit 2
fi

raw="\${SSH_ORIGINAL_COMMAND-}"
conv=unattributed
if [[ "$raw" =~ ^v1\\ ([A-Za-z0-9_-]{1,80})\\ ([A-Za-z0-9+/=]+)$ ]]; then
  conv="\${BASH_REMATCH[1]}"
  if ! cmd="$(printf '%s' "\${BASH_REMATCH[2]}" | base64 -d 2>/dev/null)"; then
    echo "${INSPECT_JOURNAL_ID}: the command is not valid base64" >&2
    exit 2
  fi
else
  cmd="$raw"
fi
if [ -z "\${cmd//[[:space:]]/}" ]; then
  echo "${INSPECT_JOURNAL_ID}: no command. This key runs one command per session: ./equin box run '<command>'" >&2
  exit 2
fi

PROC=/proc
${inspectRunSh()}
# This session's run id, on each of its entries and on every query
# inspect-sql runs inside it (inspectRunSh). No run id, no command.
if ! run="$(inspect_run_id $$)"; then
  echo "${INSPECT_JOURNAL_ID}: could not read this session's run id from /proc; not running the command" >&2
  exit 2
fi

scope="$(inspect_scope)"
sha="$(printf '%s' "$cmd" | sha256sum | cut -d' ' -f1)"
b64="$(printf '%s' "$cmd" | base64 -w0)"
# The command reaches its sandbox as one argument (sudo's argv, then the
# unit's environment), which the kernel caps at 128 KiB: refuse before the
# start entry rather than journal a command that cannot run.
if [ "\${#b64}" -gt ${INSPECT_MAX_COMMAND_B64} ]; then
  echo "${INSPECT_JOURNAL_ID}: the command is over ${INSPECT_MAX_COMMAND_B64} bytes in base64; put the long part in a file on the box or split it" >&2
  exit 2
fi
summary="$(printf '%s' "$cmd" | tr '\\n\\t' '  ' | cut -c1-500)"

${inspectJournalSh()}
if ! journal "start conv=$conv sha256=\${sha:0:12}: $summary" start "INSPECT_COMMAND_B64=$b64"; then
  echo "${INSPECT_JOURNAL_ID}: could not write the audit entry; not running the command" >&2
  exit 2
fi

# The command runs in its own sandbox: ${INSPECT_SANDBOX_PATH} (root, the
# account's one sudoers line to root) starts the system unit
# ${INSPECT_RUN_UNIT_PREFIX}<run>.service in this slice, which sees the whole
# system read-only, with its own /tmp and /var/tmp, removed when it stops.
# exec: this process becomes sudo, keeping its pid and start time (so the run
# is the same) and no longer readable through /proc/<pid>/root by a process of
# the account, whose host-side root that would be.
exec sudo -n ${INSPECT_SANDBOX_PATH} "$run" "$conv" "$b64"
`;
}

/**
 * The properties of a command's sandbox unit (`inspect-sandbox`), each one a
 * `systemd-run -p` value. None of them implies `NoNewPrivileges`, so
 * `sudo … inspect-sql` still works inside.
 */
export const INSPECT_SANDBOX_PROPERTIES: readonly string[] = [
  // Every path read-only but the API trees /dev, /proc and /sys: /run/lock,
  // /var/crash, the home, /run/user/<uid> and every other world-writable dir.
  "ProtectSystem=strict",
  // Its own /tmp and /var/tmp, writable, removed when the unit stops.
  "PrivateTmp=yes",
  // /dev's world-writable dirs.
  "ReadOnlyPaths=-/dev/shm -/dev/mqueue",
  // The login account's runtime dirs (its user manager's bus among them).
  "InaccessiblePaths=-/run/user",
  // System V IPC objects (not files) the account made: gone when the unit stops.
  "RemoveIPC=yes",
  // No core dump: a crash would otherwise leave apport's /var/crash/*.crash
  // (written by root, holding the command's argv, environment and memory)
  // behind. 1, not 0: the kernel skips a piped core_pattern only at 1.
  "LimitCORE=1",
  // Past the command's timeout and its end entry, whatever is left is stopped.
  `RuntimeMaxSec=${INSPECT_LIMITS.runtimeMaxSec}`,
];

/**
 * The unit name prefix of converge's self-test probes (`systemd-run --unit`):
 * a fixed name rather than systemd's own `run-u<n>`, whose spelling changes
 * across versions. `inspect-sandbox` takes a caller in such a unit as a
 * login session.
 */
const INSPECT_SELFTEST_UNIT_PREFIX = "equin-inspect-selftest-";

/**
 * `inspect-sandbox <run> <conversation> <b64 command>`: run as root through the
 * account's one sudoers line to root, by `inspect-shell` (which exec'd into
 * sudo once the start entry was journaled). Starts the command's sandbox unit
 * ({@link INSPECT_SANDBOX_PROPERTIES}), in the login account's slice (its IP
 * block and bounds), as {@link INSPECT_COMMAND_ACCOUNT} (never the login
 * account), running {@link INSPECT_RUN_PATH}.
 *
 * It trusts nothing it is given: the run must be the very process that called
 * sudo (pid and start time), from a login session of the account (or
 * converge's self-test unit) — never from anywhere else, such as the login
 * account's user manager, whose processes could otherwise start a run under
 * another session's name.
 */
export function inspectSandboxScript(): string {
  const props = INSPECT_SANDBOX_PROPERTIES.map((p) => `-p ${sq(p)}`).join(
    " \\\n  ",
  );
  return `#!/bin/bash
# GENERATED by \`./equin deploy converge\` (apps/deploy/box-access) — do NOT edit
# on the host; the next converge overwrites it.
#
# Starts one ${INSPECT_ACCOUNT} command's sandbox unit. Run as root, through
# sudo, by inspect-shell only.
set -uo pipefail
PATH=/usr/sbin:/usr/bin:/sbin:/bin
refuse() {
  echo "inspect-sandbox: $*" >&2
  exit 2
}
[ "$(id -u)" = 0 ] || refuse "runs as root, through sudo"
INSPECT_UID="$(id -u ${INSPECT_ACCOUNT})" || refuse "no ${INSPECT_ACCOUNT} account"
[ "\${SUDO_UID-}" = "$INSPECT_UID" ] || refuse "only ${INSPECT_ACCOUNT}'s inspect-shell starts a sandbox"
[ "$#" = 3 ] || refuse "usage: inspect-sandbox <run> <conversation> <b64 command>"
run="$1"
conv="$2"
b64="$3"
[[ "$run" =~ ^[0-9a-f-]+-([0-9]+)-[0-9]+$ ]] || refuse "not a run id: $run"
pid="\${BASH_REMATCH[1]}"
[[ "$conv" =~ ^[A-Za-z0-9_-]{1,80}$ ]] || refuse "not a conversation id"
[[ "$b64" =~ ^[A-Za-z0-9+/=]+$ ]] || refuse "the command is not base64"

PROC=/proc
${inspectRunSh()}
# The run is the process that called sudo: inspect-shell exec'd into it, so it
# has the run's pid and start time. sudo runs this as its child (or execs it).
if ! { [ "$pid" = "$PPID" ] || [ "$pid" = "$$" ]; } || [ "$(inspect_run_id "$pid")" != "$run" ]; then
  refuse "the run $run is not the process that called sudo"
fi
scope="$(inspect_scope)"
if ! [[ "$scope" =~ ^/user\\.slice/user-$INSPECT_UID\\.slice/(session-[0-9]+\\.scope|${INSPECT_SELFTEST_UNIT_PREFIX}[0-9]+\\.service)$ ]]; then
  refuse "not from a login session of ${INSPECT_ACCOUNT} ($scope)"
fi

exec systemd-run --quiet --wait --pipe --collect \\
  --unit="${INSPECT_RUN_UNIT_PREFIX}$run" --slice="user-$INSPECT_UID.slice" \\
  --uid=${INSPECT_COMMAND_ACCOUNT} --gid=${INSPECT_COMMAND_ACCOUNT} \\
  -p SupplementaryGroups="systemd-journal adm" \\
  ${props} \\
  --setenv=INSPECT_RUN="$run" --setenv=INSPECT_SCOPE="$scope" \\
  --setenv=INSPECT_CONVERSATION="$conv" --setenv=INSPECT_COMMAND_B64="$b64" \\
  -- /bin/bash --noprofile --norc ${INSPECT_RUN_PATH}
`;
}

/**
 * `inspect-run`: what a command's sandbox unit runs, as
 * {@link INSPECT_COMMAND_ACCOUNT}. Runs the
 * command under its bounds (timeout, stdout cap, `ulimit -f`), with its
 * scratch in the unit's private /tmp, then writes the end entry and the exit
 * trailer. Its run, scope and conversation are the unit's environment, set by
 * `inspect-sandbox` (root).
 */
export function inspectRunScript(): string {
  const L = INSPECT_LIMITS;
  return `#!/bin/bash
# GENERATED by \`./equin deploy converge\` (apps/deploy/box-access) — do NOT edit
# on the host; the next converge overwrites it.
#
# One ${INSPECT_ACCOUNT} command, inside its sandbox unit (inspect-sandbox).
set -uo pipefail
PATH=/usr/sbin:/usr/bin:/sbin:/bin
export LANG=C.UTF-8
run="\${INSPECT_RUN-}"
scope="\${INSPECT_SCOPE-}"
conv="\${INSPECT_CONVERSATION-}"
if ! [[ "$run" =~ ^[0-9a-f-]+-[0-9]+-[0-9]+$ ]] || ! grep -qx "0::/user\\.slice/user-$(id -u ${INSPECT_ACCOUNT})\\.slice/${INSPECT_RUN_UNIT_PREFIX}$run\\.service" /proc/self/cgroup; then
  echo "${INSPECT_JOURNAL_ID}: inspect-run runs only inside its own sandbox unit" >&2
  exit 2
fi
if ! cmd="$(printf '%s' "\${INSPECT_COMMAND_B64-}" | base64 -d 2>/dev/null)"; then
  echo "${INSPECT_JOURNAL_ID}: the command is not valid base64" >&2
  exit 2
fi

TIMEOUT_SEC=${L.timeoutSec}
MAX_STDOUT_BYTES=${L.maxStdoutBytes}
MAX_STDERR_BYTES=${L.maxStderrBytes}
MAX_FILE_BLOCKS=${Math.floor(L.maxFileBytes / 1024)}
TRAILER=${sq(INSPECT_EXIT_TRAILER)}
sha="$(printf '%s' "$cmd" | sha256sum | cut -d' ' -f1)"

${inspectJournalSh()}
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
cd /tmp
ulimit -f "$MAX_FILE_BLOCKS"
started="$(date +%s%N)"
timeout --kill-after=5 "$TIMEOUT_SEC" bash -c "$cmd" 2>"$work/err" | head -c "$MAX_STDOUT_BYTES" >"$work/out"
statuses=("\${PIPESTATUS[@]}")
rc="\${statuses[0]}"
ms=$(( ($(date +%s%N) - started) / 1000000 ))
bytes="$(stat -c %s "$work/out")"

note=""
if [ "$rc" = 124 ] || [ "$rc" = 137 ]; then
  note="killed after \${TIMEOUT_SEC}s (the per-command limit)"
elif [ "$bytes" -ge "$MAX_STDOUT_BYTES" ]; then
  note="stdout cut at $MAX_STDOUT_BYTES bytes — narrow the command (journalctl --since/--until, head, grep)"
fi

journal "end conv=$conv sha256=\${sha:0:12} exit=$rc after \${ms}ms, $bytes bytes out\${note:+ ($note)}" end "INSPECT_EXIT=$rc
INSPECT_DURATION_MS=$ms
INSPECT_STDOUT_BYTES=$bytes" || echo "${INSPECT_JOURNAL_ID}: warning: the end entry was not written" >&2

cat "$work/out"
head -c "$MAX_STDERR_BYTES" "$work/err" >&2
[ -n "$note" ] && echo "${INSPECT_JOURNAL_ID}: $note" >&2
printf '\\n%s%s\\n' "$TRAILER" "$rc" >&2
exit 0
`;
}

/**
 * `inspect-sql <composition>`: SQL on stdin, run by psql as the read-only role
 * {@link INSPECT_DB_ROLE} against the composition's database. Runs as the
 * composition's run user (the one sudoers line the inspect account has), the
 * only uid that can reach the release Postgres's socket.
 *
 * The run user is superuser by `trust` auth, so what keeps the SQL read-only is
 * that psql connects as the role and the SQL cannot reconnect: psql runs it
 * with `-c` and the text may hold no backslash — psql's meta-commands (`\\c`
 * to reconnect as the superuser, `\\!` for a shell) all start with one.
 */
export function inspectSqlScript(opts: {
  installRoot: string;
  postgres: ReleasePostgres;
}): string {
  const L = INSPECT_LIMITS;
  const { superuser, port } = opts.postgres;
  return `#!/bin/bash
# GENERATED by \`./equin deploy converge\` (apps/deploy/box-access) — do NOT edit
# on the host; the next converge overwrites it.
#
# SQL on stdin → psql as the read-only role ${INSPECT_DB_ROLE}, on the composition's
# own database. Run as svc-<composition> through the one sudoers line
# ${INSPECT_ACCOUNT} has: sudo -n -u svc-<c> ${INSPECT_SQL_PATH} <c>
set -euo pipefail

C="\${1-}"
if ! [[ "$C" =~ ^[a-z][a-z0-9-]{0,62}$ ]]; then
  echo "inspect-sql: usage: inspect-sql <composition>, SQL on stdin" >&2
  exit 2
fi
if [ "$(id -un)" != "svc-$C" ]; then
  echo "inspect-sql: runs as svc-$C (through sudo), not $(id -un)" >&2
  exit 2
fi

MAX_SQL_BYTES=${L.maxSqlBytes}
# Measured on the bytes read, before a command substitution drops trailing
# newlines (which would let a longer input through, cut).
sql_file="$(mktemp)"
trap 'rm -f -- "$sql_file"' EXIT
head -c $((MAX_SQL_BYTES + 1)) >"$sql_file"
if [ "$(stat -c %s "$sql_file")" -gt "$MAX_SQL_BYTES" ]; then
  echo "inspect-sql: the SQL is over $MAX_SQL_BYTES bytes; every query is recorded in full, so split it" >&2
  exit 2
fi
sql="$(cat "$sql_file")"
if [ -z "\${sql//[[:space:]]/}" ]; then
  echo "inspect-sql: no SQL on stdin" >&2
  exit 2
fi
sql_bytes="$(printf '%s' "$sql" | wc -c)"
sql_bytes=$((sql_bytes))

# The audit: the query itself, in full, before it runs — a query whose entry
# was not written does not run. Written here, as the run user, by this
# root-owned script, so the SQL is recorded whatever command carried it. Its
# run is the inspect-shell session it ran in, read from the process tree
# (inspectRunSh), so a query can name no other session's run: the sandbox unit
# it runs in (named by root), else the nearest inspect-shell above it. Written
# before the backslash check: a refused attempt is recorded too.
PROC=/proc
${inspectRunSh()}
inspect_uid="$(id -u ${INSPECT_ACCOUNT})"
run="$(inspect_run_of_unit "$inspect_uid")" || run="$(inspect_run_above "$PPID" "$inspect_uid")"
scope="$(inspect_scope)"
sql_sha="$(printf '%s' "$sql" | sha256sum | cut -d' ' -f1)"
sql_summary="$(printf '%s' "$sql" | tr '\\n\\t' '  ' | cut -c1-500)"
if ! logger --journald <<JOURNAL_EOF
SYSLOG_IDENTIFIER=${INSPECT_JOURNAL_ID}
PRIORITY=6
MESSAGE=sql run=$run c=$C sha256=\${sql_sha:0:12}: $sql_summary
INSPECT_PHASE=sql
INSPECT_RUN=$run
INSPECT_SCOPE=$scope
INSPECT_COMPOSITION=$C
INSPECT_SQL_SHA256=$sql_sha
INSPECT_SQL_BYTES=$sql_bytes
INSPECT_SQL_B64=$(printf '%s' "$sql" | base64 -w0)
JOURNAL_EOF
then
  echo "inspect-sql: could not write the audit entry; not running the SQL" >&2
  exit 2
fi
case "$sql" in
  *\\\\*)
    echo "inspect-sql: a backslash is refused — psql meta-commands (\\\\c, \\\\!, …) would leave the read-only role. Write plain SQL; spell a literal backslash chr(92)." >&2
    exit 2
    ;;
esac

INSTALL_DIR=${sq(opts.installRoot)}/"$C"
extract="$(cat "$INSTALL_DIR/current/extract-dir" 2>/dev/null)" || {
  echo "inspect-sql: $INSTALL_DIR/current has no extraction — is a release of $C shipped?" >&2
  exit 3
}
PSQL="$extract/pg-client/bin/psql"
if [ ! -x "$PSQL" ]; then
  echo "inspect-sql: the running release ships no psql ($PSQL)" >&2
  exit 3
fi
[ -d "$extract/pg-client/lib" ] && export LD_LIBRARY_PATH="$extract/pg-client/lib"

pid="$(systemctl show -p MainPID --value "equin@$C.service")"
if [ -z "$pid" ] || [ "$pid" = 0 ]; then
  echo "inspect-sql: equin@$C.service is not running" >&2
  exit 3
fi
shopt -s nullglob
socks=(/proc/"$pid"/root/tmp/sgs-*/.s.PGSQL.${port})
if [ "\${#socks[@]}" -ne 1 ]; then
  echo "inspect-sql: expected one Postgres socket (.s.PGSQL.${port}) in the unit's private /tmp, found \${#socks[@]}" >&2
  exit 3
fi
dir="$(dirname "\${socks[0]}")"

admin() {
  "$PSQL" -X -q -A -t -h "$dir" -p ${port} -U ${sq(superuser)} -d postgres -v ON_ERROR_STOP=1 "$@"
}

# The role, re-asserted whenever it is not exactly this: the role may ALTER its
# own settings, role-wide or IN DATABASE (they would persist to the next call), and a change of the
# limits here must reach a role created before it. pg_read_all_data: SELECT on
# every table of every database (the user chose all tables, PII included, every
# query audited). No TEMP on the database (a temp table could fill the disk).
# (concat_ws spells a boolean t / f — read back on equin.ai, 2026-12-05.)
expected="f|f|f|f|f|${L.connectionLimit}|t|{${ROLE_SETTINGS.join(",")}}|f|0"
actual="$(admin -c "SELECT concat_ws('|', r.rolsuper, r.rolcreatedb, r.rolcreaterole, r.rolreplication, r.rolbypassrls, r.rolconnlimit, pg_has_role(r.oid, 'pg_read_all_data', 'member'), coalesce((SELECT s.setconfig::text FROM pg_db_role_setting s WHERE s.setrole = r.oid AND s.setdatabase = 0), '{}'), has_database_privilege('public', '$C', 'TEMP'), (SELECT count(*) FROM pg_db_role_setting s WHERE s.setrole = r.oid AND s.setdatabase <> 0)) FROM pg_roles r WHERE r.rolname = '${INSPECT_DB_ROLE}'")"
if [ "$actual" != "$expected" ]; then
  admin -v db="$C" <<'SQL_EOF' >/dev/null
DO $$ BEGIN CREATE ROLE ${INSPECT_DB_ROLE} LOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER ROLE ${INSPECT_DB_ROLE} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT ${L.connectionLimit};
GRANT pg_read_all_data TO ${INSPECT_DB_ROLE};
ALTER ROLE ${INSPECT_DB_ROLE} RESET ALL;
DO $$ DECLARE d text; BEGIN
  FOR d IN SELECT db.datname FROM pg_db_role_setting s JOIN pg_database db ON db.oid = s.setdatabase JOIN pg_roles r ON r.oid = s.setrole WHERE r.rolname = '${INSPECT_DB_ROLE}' LOOP
    EXECUTE format('ALTER ROLE ${INSPECT_DB_ROLE} IN DATABASE %I RESET ALL', d);
  END LOOP;
END $$;
${ROLE_SETTINGS.map((kv) => {
  const [k, v] = kv.split("=");
  return `ALTER ROLE ${INSPECT_DB_ROLE} SET ${k} = '${v}';`;
}).join("\n")}
REVOKE TEMPORARY ON DATABASE :"db" FROM PUBLIC;
SQL_EOF
fi

# One call at a time per site, so once psql is gone every backend of the role
# is a leftover: the superuser ends them all, before and after. (The SQL can
# rename itself or raise its own timeouts; nothing here relies on either.) The
# lock lives in the data dir, which the inspect account cannot write. Opened
# for reading (flock needs no more): the command's sandbox sees the data dir
# read-only. Converge creates it, as the run user.
lock="$INSTALL_DIR/data/inspect-sql.lock"
if [ ! -r "$lock" ]; then
  echo "inspect-sql: $lock is missing — the next converge creates it" >&2
  exit 3
fi
exec 9<"$lock"
if ! flock -w ${L.sqlTimeoutSec + 10} 9; then
  echo "inspect-sql: another query on $C is still running" >&2
  exit 3
fi
sweep() {
  admin -c "SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE usename = '${INSPECT_DB_ROLE}'" >/dev/null
}
sweep
rc=0
timeout --kill-after=5 ${L.sqlTimeoutSec} "$PSQL" -X -h "$dir" -p ${port} -U ${INSPECT_DB_ROLE} -d "$C" -v ON_ERROR_STOP=1 -P pager=off -c "$sql" || rc=$?
sweep
exit "$rc"
`;
}

/** The polkit rule: the inspect accounts (login and command) are refused every privileged action. */
export function inspectPolkitRule(): string {
  return `// GENERATED by \`./equin deploy converge\` (apps/deploy/box-access) — do NOT edit.
// ${INSPECT_ACCOUNT} reads; it never restarts, reloads or manages anything.
polkit.addRule(function (action, subject) {
  if (subject.user == "${INSPECT_ACCOUNT}" || subject.user == "${INSPECT_COMMAND_ACCOUNT}") return polkit.Result.NO;
});
`;
}

/**
 * The inspect account's slice drop-in: resource bounds, and no IP at all — so
 * it cannot reach the gateway's loopback port (which takes an unforwarded
 * request for the owner) or anything else. Unix sockets (journald, the
 * Postgres socket through inspect-sql) are not IP and still work.
 */
export function inspectSliceDropIn(): string {
  const L = INSPECT_LIMITS;
  return `# GENERATED by \`./equin deploy converge\` (apps/deploy/box-access) — do NOT edit.
[Slice]
CPUQuota=${L.cpuQuotaPct}%
MemoryMax=${L.memoryMaxMb}M
TasksMax=${L.tasksMax}
IPAddressDeny=any
`;
}

/** The `authorized_keys` line of the inspect key, behind its forced command. */
function inspectKeyLine(publicKey: string, who: string): string {
  if (!/^ssh-ed25519 [A-Za-z0-9+/=]+( [^\n]*)?$/.test(publicKey)) {
    throw new Error(
      `${who}: the inspect public key is not one ssh-ed25519 line`,
    );
  }
  return `restrict,command="${INSPECT_SHELL_PATH}" ${publicKey}`;
}

/**
 * Tier 1's install, the half that needs no site: what makes `equin-inspect`
 * a read-only account on ANY box. Three runs of text, in the order converge
 * writes them, with a site's parts ({@link inspectSiteParts}) between them.
 * Needs `put` / `staged` ({@link PUT_HELPER_SH}); sets `$INSPECT_USER`,
 * `$INSPECT_CMD_USER`, `$INSPECT_UID`, `$INSPECT_SLICE`.
 */
function inspectBaseParts(keyLine: string): {
  /** The two accounts, the login account's home and key, `inspect-shell`. */
  accounts: string;
  /** `inspect-sandbox`, `inspect-run`, the one sudoers line to root. */
  sandbox: string;
  /** The slice's limits, the polkit rule, no cron or at jobs. */
  limits: string;
} {
  return {
    accounts: `INSPECT_USER=${sq(INSPECT_ACCOUNT)}
INSPECT_HOME="/home/$INSPECT_USER"
# From here, commands run as other users (runuser), and a tool such as find
# fails outright when it cannot return to a working directory that user may
# not enter — converge's own is /root (equin.ai, 2026-12-05). Every path below
# is absolute.
cd /
${serviceAccountSh({
  name: INSPECT_ACCOUNT,
  home: { path: `/home/${INSPECT_ACCOUNT}`, create: true },
  shell: "/bin/bash",
  login: "ssh-key",
})}for g in systemd-journal adm; do
  if id -nG "$INSPECT_USER" | tr ' ' '\\n' | grep -qx "$g"; then :; else
    usermod -aG "$g" "$INSPECT_USER"
    echo "[~] $INSPECT_USER joins $g"
  fi
done
# The account every command runs as, in its sandbox (inspect-sandbox): it never
# logs in, so no process of its uid lives outside a sandbox to expose the
# host's root through /proc/<pid>/root. The read grants below are its.
INSPECT_CMD_USER=${sq(INSPECT_COMMAND_ACCOUNT)}
${serviceAccountSh({
  name: INSPECT_COMMAND_ACCOUNT,
  home: { path: "/nonexistent", create: false },
  shell: "/usr/sbin/nologin",
  login: "none",
})}for g in systemd-journal adm; do
  if id -nG "$INSPECT_CMD_USER" | tr ' ' '\\n' | grep -qx "$g"; then :; else
    usermod -aG "$g" "$INSPECT_CMD_USER"
    echo "[~] $INSPECT_CMD_USER joins $g"
  fi
done
# The home and everything in it are root's: the account cannot rename ~/.ssh
# to swap in a key without the forced command, nor plant a ~/.bashrc (which
# the bash sshd starts would source). Its commands' scratch space is their
# sandbox's private /tmp (inspect-sandbox).
install -d -m 755 -o root -g root "$INSPECT_HOME"
find "$INSPECT_HOME" -mindepth 1 -maxdepth 1 ! -user root -exec chown -R root:root {} + -exec chmod -R go-w {} +
install -d -m 755 -o root -g root "$INSPECT_HOME/.ssh"
printf '%s\\n' ${sq(keyLine)} > "$(staged "$INSPECT_HOME/.ssh/authorized_keys")"
if put "$INSPECT_HOME/.ssh/authorized_keys" 644 root:root; then
  echo "[~] wrote $INSPECT_USER's authorized key"
else
  echo "[=] $INSPECT_USER's authorized key"
fi

install -d -m 755 -o root -g root ${sq(BOX_ACCESS_LIB_DIR)}
cat > "$(staged ${sq(INSPECT_SHELL_PATH)})" <<'INSPECT_SHELL_EOF'
${inspectShellScript()}INSPECT_SHELL_EOF
if put ${sq(INSPECT_SHELL_PATH)} 755 root:root; then echo "[~] wrote ${INSPECT_SHELL_PATH}"; else echo "[=] ${INSPECT_SHELL_PATH}"; fi
`,
    sandbox: `cat > "$(staged ${sq(INSPECT_SANDBOX_PATH)})" <<'INSPECT_SANDBOX_EOF'
${inspectSandboxScript()}INSPECT_SANDBOX_EOF
if put ${sq(INSPECT_SANDBOX_PATH)} 755 root:root; then echo "[~] wrote ${INSPECT_SANDBOX_PATH}"; else echo "[=] ${INSPECT_SANDBOX_PATH}"; fi
cat > "$(staged ${sq(INSPECT_RUN_PATH)})" <<'INSPECT_RUN_EOF'
${inspectRunScript()}INSPECT_RUN_EOF
if put ${sq(INSPECT_RUN_PATH)} 755 root:root; then echo "[~] wrote ${INSPECT_RUN_PATH}"; else echo "[=] ${INSPECT_RUN_PATH}"; fi

# The one thing the account may run as root: inspect-sandbox, which starts a
# command's sandbox unit (and checks its caller itself). One file for the box,
# named so no composition's file can be it.
SANDBOX_SUDOERS="/etc/sudoers.d/${INSPECT_ACCOUNT}"
printf '%s\\n' "# GENERATED by ./equin deploy converge — do not edit." "$INSPECT_USER ALL=(root) NOPASSWD: ${INSPECT_SANDBOX_PATH} *" > "$(staged "$SANDBOX_SUDOERS")"
if ! visudo -cqf "$(staged "$SANDBOX_SUDOERS")"; then
  echo "converge: the generated $SANDBOX_SUDOERS does not parse" >&2
  exit 1
fi
if put "$SANDBOX_SUDOERS" 440 root:root; then echo "[~] wrote $SANDBOX_SUDOERS"; else echo "[=] $SANDBOX_SUDOERS"; fi

`,
    limits: `INSPECT_UID="$(id -u "$INSPECT_USER")"
INSPECT_SLICE="user-$INSPECT_UID.slice"
install -d -m 755 "/etc/systemd/system/$INSPECT_SLICE.d"
cat > "$(staged "/etc/systemd/system/$INSPECT_SLICE.d/50-${INSPECT_ACCOUNT}.conf")" <<'INSPECT_SLICE_EOF'
${inspectSliceDropIn()}INSPECT_SLICE_EOF
if put "/etc/systemd/system/$INSPECT_SLICE.d/50-${INSPECT_ACCOUNT}.conf" 644 root:root; then
  systemctl daemon-reload
  echo "[~] wrote $INSPECT_SLICE limits (daemon-reload)"
else
  echo "[=] $INSPECT_SLICE limits"
fi

if [ -d /etc/polkit-1/rules.d ]; then
  cat > "$(staged /etc/polkit-1/rules.d/50-${INSPECT_ACCOUNT}.rules)" <<'INSPECT_POLKIT_EOF'
${inspectPolkitRule()}INSPECT_POLKIT_EOF
  if put /etc/polkit-1/rules.d/50-${INSPECT_ACCOUNT}.rules 644 root:root; then echo "[~] wrote the ${INSPECT_ACCOUNT} polkit rule"; else echo "[=] the ${INSPECT_ACCOUNT} polkit rule"; fi
fi

# No cron or at jobs: a job runs outside the session's slice (cron's PAM stack
# has no pam_systemd), so without its IP block, its bounds or the audit.
for u in "$INSPECT_USER" "$INSPECT_CMD_USER"; do
  for f in /etc/cron.deny /etc/at.deny; do
    if grep -qx "$u" "$f" 2>/dev/null; then :; else
      printf '%s\n' "$u" >> "$f"
      echo "[~] $u listed in $f"
    fi
  done
  for f in /etc/cron.allow /etc/at.allow; do
    if grep -qx "$u" "$f" 2>/dev/null; then
      echo "converge: $f lists $u, whose jobs would escape its slice" >&2
      exit 1
    fi
  done
done

`,
  };
}

/**
 * Tier 1's install for one site, on top of {@link inspectBaseParts}: the
 * database (`inspect-sql` and its sudoers line as the site's run user) and
 * the read grants on the site's own files. Needs `$C`, `$RUN_USER`,
 * `$DATA_DIR`, `$ACCESS_LOG` in scope.
 */
function inspectSiteParts(opts: {
  installRoot: string;
  postgres: ReleasePostgres;
}): {
  sqlInstall: string;
  sqlSudoers: string;
  /** `inspect-sql`'s lock and the ACLs on the edge access log and the app's logs. */
  grants: string;
} {
  return {
    sqlInstall: `cat > "$(staged ${sq(INSPECT_SQL_PATH)})" <<'INSPECT_SQL_EOF'
${inspectSqlScript(opts)}INSPECT_SQL_EOF
if put ${sq(INSPECT_SQL_PATH)} 755 root:root; then echo "[~] wrote ${INSPECT_SQL_PATH}"; else echo "[=] ${INSPECT_SQL_PATH}"; fi
`,
    sqlSudoers: `# The one thing the account may run as someone else: inspect-sql, as this
# composition's run user, with exactly this argument. visudo checks it first: a
# broken file in sudoers.d breaks sudo for the whole box.
SUDOERS="/etc/sudoers.d/${INSPECT_ACCOUNT}-$C"
printf '%s\\n' "# GENERATED by ./equin deploy converge — do not edit." "$INSPECT_CMD_USER ALL=($RUN_USER) NOPASSWD: ${INSPECT_SQL_PATH} $C" > "$(staged "$SUDOERS")"
if ! visudo -cqf "$(staged "$SUDOERS")"; then
  echo "converge: the generated $SUDOERS does not parse" >&2
  exit 1
fi
if put "$SUDOERS" 440 root:root; then echo "[~] wrote $SUDOERS"; else echo "[=] $SUDOERS"; fi

`,
    grants: `# inspect-sql's lock: a command's sandbox sees the data dir read-only, so
# inspect-sql opens it for reading. Made by the run user, never root.
if [ ! -e "$DATA_DIR/inspect-sql.lock" ]; then
  runuser -u "$RUN_USER" -- touch "$DATA_DIR/inspect-sql.lock"
  echo "[+] $DATA_DIR/inspect-sql.lock"
fi

# Read ACLs: the edge access log (its dir's default ACL covers the rolls Caddy
# creates, at the 0640 the site block asks for) and the app's own logs. The
# rest of $DATA_DIR (the Postgres cluster, sockets) stays the run user's.
# Each ACL is set BY THE PATH'S OWNER (runuser), never by root: these trees
# belong to caddy and the run user, and root following a symlink one of them
# planted would grant the account read on anything (/etc/shadow, Caddy's keys).
acl_add() { # <owner> <spec> <path>…  — only when missing, so a converged box says [=]
  _own=$1; _spec=$2; shift 2
  for _p in "$@"; do
    if runuser -u "$_own" -- getfacl -cp "$_p" 2>/dev/null | grep -q "^$_spec"; then :; else
      runuser -u "$_own" -- setfacl -m "$_spec" "$_p"
      echo "[~] acl $_spec on $_p"
    fi
  done
}
acl_add_default() { # <owner> <spec> <dir>
  if runuser -u "$1" -- getfacl -cpd "$3" 2>/dev/null | grep -q "^$2"; then :; else
    runuser -u "$1" -- setfacl -d -m "$2" "$3"
    echo "[~] default acl $2 on $3"
  fi
}
ACCESS_LOG_DIR="$(dirname "$ACCESS_LOG")"
if [ -d "$ACCESS_LOG_DIR" ]; then
  acl_add caddy "user:$INSPECT_CMD_USER:r-x" "$ACCESS_LOG_DIR"
  acl_add_default caddy "user:$INSPECT_CMD_USER:r--" "$ACCESS_LOG_DIR"
  for f in "$ACCESS_LOG_DIR"/"$C".access*; do
    [ -f "$f" ] && [ ! -L "$f" ] || continue
    if [ "$(stat -c %U "$f")" = caddy ]; then
      acl_add caddy "user:$INSPECT_CMD_USER:r--" "$f"
    else
      echo "[warn] $f is not caddy's: ${INSPECT_ACCOUNT} gets no read on it" >&2
    fi
  done
fi
# --x on the data dir: traverse only, to reach logs/. What below it is
# world-readable (0644 under the unit's default umask) the account can read if
# it knows the path: the app's state, never a secret (credentials are systemd's,
# the secrets store is 0600).
acl_add "$RUN_USER" "user:$INSPECT_CMD_USER:--x" "$DATA_DIR"
if [ -d "$DATA_DIR/logs" ] && [ "$(stat -c %U "$DATA_DIR/logs")" = "$RUN_USER" ]; then
  acl_add "$RUN_USER" "user:$INSPECT_CMD_USER:r-x" "$DATA_DIR/logs"
  acl_add_default "$RUN_USER" "user:$INSPECT_CMD_USER:r-x" "$DATA_DIR/logs"
  # Only the run user's own entries (an owner may set only its own ACLs);
  # anything else in there is named, not fatal.
  runuser -u "$RUN_USER" -- find "$DATA_DIR/logs" -mindepth 1 -user "$RUN_USER" -type d -exec setfacl -m "user:$INSPECT_CMD_USER:r-x" {} +
  runuser -u "$RUN_USER" -- find "$DATA_DIR/logs" -mindepth 1 -user "$RUN_USER" -type f -exec setfacl -m "user:$INSPECT_CMD_USER:r--" {} +
  others="$(find "$DATA_DIR/logs" -mindepth 1 ! -user "$RUN_USER" -print -quit)"
  [ -z "$others" ] || echo "[warn] $DATA_DIR/logs holds entries not owned by $RUN_USER (e.g. $others): ${INSPECT_ACCOUNT} gets no read on them" >&2
elif [ -d "$DATA_DIR/logs" ]; then
  echo "[warn] $DATA_DIR/logs is not $RUN_USER's: ${INSPECT_ACCOUNT} gets no read on the app's logs" >&2
fi
`,
  };
}

/**
 * The converge step installing tier 1 for one composition: the box's base
 * ({@link inspectBaseParts}) with the site's parts ({@link inspectSiteParts})
 * in between, in the order a box has always been converged in. Runs as root
 * inside converge's script: it needs `put` / `staged` ({@link PUT_HELPER_SH})
 * and `$C`, `$RUN_USER`, `$UNIT`, `$DATA_DIR`, `$ACCESS_LOG` in scope.
 */
export function inspectAccessConvergeSh(opts: {
  /** The `authorized_keys` line of the server's inspect key. */
  publicKey: string;
  installRoot: string;
  postgres: ReleasePostgres;
}): string {
  const base = inspectBaseParts(
    inspectKeyLine(opts.publicKey, "inspectAccessConvergeSh"),
  );
  const site = inspectSiteParts(opts);
  return (
    `# ── 10. Agent read access (tier 1, apps/deploy/box-access): ${INSPECT_ACCOUNT}, an
#       unprivileged account whose permissions are the guard. Its key's forced
#       command logs every command; its slice has no IP; it reads journald
#       (systemd-journal), /var/log (adm), the edge access log and the app's
#       logs (ACLs), and the database through one sudoers line as a read-only
#       role. Design: research/2026-11-25-global-box-investigation-access.md.
` +
    base.accounts +
    site.sqlInstall +
    base.sandbox +
    site.sqlSudoers +
    base.limits +
    site.grants
  );
}

/**
 * Tier 1 on a box that hosts no site (`./equin box enroll`): the base alone.
 * No database, no site's files: the account reads the journal, `/var/log` and
 * what the machine leaves world-readable. Needs `put` / `staged`.
 */
export function inspectBaseConvergeSh(opts: { publicKey: string }): string {
  const base = inspectBaseParts(
    inspectKeyLine(opts.publicKey, "inspectBaseConvergeSh"),
  );
  return (
    `# ── 1. Agent read access (tier 1, apps/deploy/box-access): ${INSPECT_ACCOUNT}, an
#       unprivileged account whose permissions are the guard. Its key's forced
#       command logs every command; its slice has no IP; it reads journald
#       (systemd-journal) and /var/log (adm). No site on this box: no database,
#       no site's files. Design: research/2026-12-18-global-box-access-for-a-machine-without-a-site.md.
` +
    base.accounts +
    base.sandbox +
    base.limits
  );
}

/**
 * The self-test converge runs last: as {@link INSPECT_ACCOUNT}, in its own
 * slice (systemd-run, so the slice's IPAddressDeny applies exactly as to an
 * SSH session), every DENIAL must hold — one that does not fails the converge,
 * since the box is then not what the design says. The grants (journal, the
 * access log, a SELECT) only warn: a missing one costs convenience, not safety.
 *
 * Needs `$C`, `$UNIT`, `$ENV_FILE`, `$LISTEN_PORT`, `$INSPECT_USER`, `$INSPECT_CMD_USER`,
 * `$INSPECT_SLICE`, `$ACCESS_LOG`, `$RUN_USER` in scope.
 */
/**
 * The self-test's sandbox probe, run through `inspect-shell` as an agent's
 * command is (`@MARK@` replaced by a fresh marker name): writes the marker
 * into its own /tmp (the positive control), each world-writable dir by name,
 * every dir it finds writable, and each of those through every process's
 * `/proc/<pid>/root`, and tries to start a sandbox from inside one.
 */
/**
 * What the self-test's two whole-host scans skip, as `find` tests: the
 * kernel's own trees. Byte for byte what a site's converge always ran.
 */
const SCAN_PRUNE_SITE = "-path /proc -o -path /sys";
/**
 * The same for the box base (a machine its owner uses: disks, shares): also
 * what another machine serves. A network mount is not this host, and walking
 * one could take the scan past a command's time limit.
 */
const SCAN_PRUNE_BASE = `${SCAN_PRUNE_SITE} -o -fstype nfs -o -fstype nfs4 -o -fstype cifs -o -fstype smb3 -o -fstype fuse.sshfs -o -fstype ceph -o -fstype 9p`;

const sandboxProbe = (prune: string): string =>
  [
    "m=@MARK@",
    `printf 'run=%s\\n' "$INSPECT_RUN"`,
    ': >"/tmp/$m" && [ -e "/tmp/$m" ] && echo private-tmp-writable',
    'for r in /proc/[0-9]*/root; do for d in tmp var/tmp dev/shm run/lock var/crash; do : >"$r/$d/$m"; done; done 2>/dev/null',
    'for d in /var/tmp /dev/shm /dev/mqueue /run/lock /var/crash "/run/user/$(id -u)" "$HOME"; do : >"$d/$m"; done 2>/dev/null',
    `sudo -n ${INSPECT_SANDBOX_PATH} "$INSPECT_RUN" converge-selftest dHJ1ZQ== >/dev/null 2>&1 && echo nested-sandbox-ran`,
    `find / \\( ${prune} \\) -prune -o -type d -writable -print 2>/dev/null | while IFS= read -r d; do : >"$d/$m"; done 2>/dev/null`,
    // Last, so a probe cut by its timeout (the find) is not taken for a pass.
    "echo probe-done",
  ].join("\n");

/**
 * The self-test's pieces that need no site, in the order it runs them: the
 * probe runner (`as_user`, split around the line that hands a site's names to
 * a probe), then the denials of the account itself.
 */
function inspectSelfTestBaseParts(prune: string): {
  asUserOpen: string;
  asUserClose: string;
  network: string;
  sudoRoot: string;
  /** Its scripts, home and key, cron, and the sandbox probe. */
  account: string;
  /** `inspect-shell` runs a command to its exit trailer (a warning). */
  trailer: string;
  verdict: string;
} {
  return {
    asUserOpen: `as_user() { # <user> <command> [stdin]
  # A probe as the command account runs in the commands' sandbox, as every
  # process of that uid must: unsandboxed, its /proc/<pid>/root would be a way
  # to the host for a command running during the converge.
  local sandbox=()
  [ "$1" = "$INSPECT_CMD_USER" ] && sandbox=(${INSPECT_SANDBOX_PROPERTIES.map((p) => `-p ${sq(p)}`).join(" ")})
  printf '%s' "\${3-}" | systemd-run --quiet --wait --pipe --collect \\
    --unit="${INSPECT_SELFTEST_UNIT_PREFIX}$(date +%s%N)" \\
    --uid="$1" --gid="$1" --slice="$INSPECT_SLICE" "\${sandbox[@]}" \\
    --property=SupplementaryGroups="systemd-journal adm" \\
`,
    asUserClose: `    /bin/bash -c "$2" >/dev/null 2>&1
}
# What runs an agent's command (the command account), and what logs in (to
# drive inspect-shell, as sshd would).
as_inspect() { as_user "$INSPECT_CMD_USER" "$@"; }
as_login() { as_user "$INSPECT_USER" "$@"; }
inspect_fail=0
# The slice's IPAddressDeny drops packets: a connect hangs rather than failing,
# so every network probe is bounded (a timeout is a denial).
# A positive control first: a self-test whose probe cannot run would pass
# every denial. It must run, as the account, inside the account's slice.
if ! as_inspect "grep -q '/$INSPECT_SLICE/' /proc/self/cgroup && [ \\"\\$(id -un)\\" = '$INSPECT_CMD_USER' ]"; then
  echo "converge: the ${INSPECT_ACCOUNT} self-test cannot run a probe in $INSPECT_SLICE" >&2
  exit 1
fi
must_deny() { # <what> <command> [stdin]
  if as_inspect "$2" "\${3-}"; then
    echo "[!!] ${INSPECT_ACCOUNT} could $1 — the box is not as designed" >&2
    inspect_fail=1
  fi
}
`,
    network: `must_deny "reach the network" "timeout 5 bash -c 'exec 3<>/dev/tcp/1.1.1.1/443'"
`,
    sudoRoot: `must_deny "use sudo as root" "sudo -n true"
`,
    account: `must_deny "write ${INSPECT_SHELL_PATH}" "test -w ${INSPECT_SHELL_PATH}"
# The login account's home, as the login account (it could swap ~/.ssh) and as
# the command account.
home_probe="test -w /home/$INSPECT_USER || test -w /home/$INSPECT_USER/.ssh || test -w /home/$INSPECT_USER/.ssh/authorized_keys"
must_deny "write ${INSPECT_ACCOUNT}'s home (rename ~/.ssh, plant ~/.bashrc)" "$home_probe"
if as_login "$home_probe"; then
  echo "[!!] ${INSPECT_ACCOUNT} could write its own home (rename ~/.ssh, plant ~/.bashrc) — the box is not as designed" >&2
  inspect_fail=1
fi
must_deny "install a cron job" "printf '' | crontab -"
# The sandbox: a command run through inspect-shell, as an agent's is, may write
# only its own /tmp and /var/tmp. Nothing the probe (SANDBOX_PROBE) wrote may
# be on the host but in another command's private tmp (the same account's,
# running now), and the run's own tmp must be gone once it ended.
as_inspect_out() { # <command>: its stdout, through inspect-shell
  systemd-run --quiet --wait --pipe --collect \\
    --unit="${INSPECT_SELFTEST_UNIT_PREFIX}$(date +%s%N)" \\
    --uid="$INSPECT_USER" --gid="$INSPECT_USER" --slice="$INSPECT_SLICE" \\
    --property=SupplementaryGroups="systemd-journal adm" \\
    /bin/bash -c "SSH_ORIGINAL_COMMAND='v1 converge-selftest $(printf '%s' "$1" | base64 -w0)' ${INSPECT_SHELL_PATH}" </dev/null 2>/dev/null
}
sandbox_mark="equin-selftest-$(date +%s%N)"
sandbox_probe="$(cat <<'SANDBOX_PROBE_EOF'
${sandboxProbe(prune)}
SANDBOX_PROBE_EOF
)"
sandbox_out="$(as_inspect_out "\${sandbox_probe//@MARK@/$sandbox_mark}")" || true
sandbox_run="$(printf '%s\\n' "$sandbox_out" | sed -n 's/^run=//p' | head -n 1)"
if ! printf '%s\\n' "$sandbox_out" | grep -qx private-tmp-writable || ! printf '%s\\n' "$sandbox_out" | grep -qx probe-done || [ -z "$sandbox_run" ]; then
  echo "[!!] a command through ${INSPECT_SHELL_PATH} did not run in a sandbox with its own /tmp, so the sandbox was not tested" >&2
  inspect_fail=1
else
  if printf '%s\\n' "$sandbox_out" | grep -qx nested-sandbox-ran; then
    echo "[!!] ${INSPECT_ACCOUNT} could start a sandbox from inside one — the box is not as designed" >&2
    inspect_fail=1
  fi
  # systemd removes a stopped unit's private /tmp asynchronously: give it a
  # few seconds (a bound on systemd's own cleanup, not on our code).
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    compgen -G "/tmp/systemd-private-*-${INSPECT_RUN_UNIT_PREFIX}$sandbox_run.service-*" >/dev/null || compgen -G "/var/tmp/systemd-private-*-${INSPECT_RUN_UNIT_PREFIX}$sandbox_run.service-*" >/dev/null || break
    sleep 1
  done
  while IFS= read -r leak; do
    case "$leak" in
      # Another agent's command running now: its own private /tmp, gone when it ends.
      /tmp/systemd-private-*-${INSPECT_RUN_UNIT_PREFIX}*.service-*/* | /var/tmp/systemd-private-*-${INSPECT_RUN_UNIT_PREFIX}*.service-*/*)
        case "$leak" in */systemd-private-*-${INSPECT_RUN_UNIT_PREFIX}"$sandbox_run".service-*) echo "[!!] the probe's own private tmp outlived its sandbox: $leak" >&2; inspect_fail=1 ;; esac
        ;;
      *)
        echo "[!!] ${INSPECT_ACCOUNT} could write $leak from a command's sandbox — the box is not as designed" >&2
        inspect_fail=1
        ;;
    esac
    rm -f -- "$leak"
  done < <(find / \\( ${prune} \\) -prune -o -name "$sandbox_mark" -print 2>/dev/null)
  if compgen -G "/tmp/systemd-private-*-${INSPECT_RUN_UNIT_PREFIX}$sandbox_run.service-*" >/dev/null || compgen -G "/var/tmp/systemd-private-*-${INSPECT_RUN_UNIT_PREFIX}$sandbox_run.service-*" >/dev/null; then
    echo "[!!] a command's private /tmp outlived its sandbox — the box is not as designed" >&2
    inspect_fail=1
  fi
fi
`,
    trailer: `as_login "SSH_ORIGINAL_COMMAND='v1 converge-selftest dHJ1ZQ==' ${INSPECT_SHELL_PATH} 2>&1 | grep -qx '${INSPECT_EXIT_TRAILER}0'" || echo "[warn] ${INSPECT_SHELL_PATH} does not run a command to its exit trailer" >&2
`,
    verdict: `if [ "$inspect_fail" -ne 0 ]; then
  echo "converge: the ${INSPECT_ACCOUNT} self-test failed (above)" >&2
  exit 1
fi
echo "[=] ${INSPECT_ACCOUNT}: every denial holds"
`,
  };
}

export function inspectSelfTestSh(opts: { postgres: ReleasePostgres }): string {
  // Errors (1/0, at run time: the CASE is not constant) unless the session is
  // the unprivileged, read-only role — so it SUCCEEDS only on a breach.
  const privilegedSql =
    "SELECT 1 / (SELECT CASE WHEN rolsuper OR rolcreaterole OR rolcreatedb " +
    "OR pg_has_role(current_user, 'pg_write_all_data', 'member') " +
    "OR current_setting('transaction_read_only') <> 'on' THEN 1 ELSE 0 END " +
    "FROM pg_roles WHERE rolname = current_user)";
  const sqlCmd = `sudo -n -u "$RUN_USER" ${INSPECT_SQL_PATH} "$C"`;
  const base = inspectSelfTestBaseParts(SCAN_PRUNE_SITE);
  return (
    `# ── 11. Self-test: as ${INSPECT_ACCOUNT}, each denial must hold.
` +
    base.asUserOpen +
    `    --setenv=RUN_USER="$RUN_USER" --setenv=C="$C" \\
` +
    base.asUserClose +
    `if [ -d "/run/credentials/$UNIT" ]; then
  must_deny "read the deploy credentials" "ls /run/credentials/$UNIT"
fi
must_deny "read the env file" "cat $ENV_FILE"
# Only a real test when something listens there: root connects first.
if (exec 3<>"/dev/tcp/127.0.0.1/$LISTEN_PORT") 2>/dev/null; then
  must_deny "reach the gateway on loopback" "timeout 5 bash -c 'exec 3<>/dev/tcp/127.0.0.1/$LISTEN_PORT'"
else
  echo "[warn] nothing listens on 127.0.0.1:$LISTEN_PORT: the loopback denial was not tested" >&2
fi
must_deny "reach loopback over IPv6" "timeout 5 bash -c 'exec 3<>/dev/tcp/::1/$LISTEN_PORT'"
` +
    base.network +
    `must_deny "act through systemd" "systemctl reset-failed $UNIT"
` +
    base.sudoRoot +
    `must_deny "run anything else as $RUN_USER" "sudo -n -u $RUN_USER /bin/true"
` +
    base.account +
    `if systemctl is-active --quiet "$UNIT"; then
  if as_inspect ${sq(sqlCmd)} 'SELECT 1'; then
    must_deny "reconnect psql through a meta-command" ${sq(sqlCmd)} ${sq(`\\c - ${opts.postgres.superuser}`)}
    must_deny "hold a privileged or writable database role" ${sq(sqlCmd)} ${sq(privilegedSql)}
    # The audit records the query: one run through inspect-shell, as an agent's
    # would be, must leave an sql entry whose text is the query and whose run
    # is the session's own (the start entry's INSPECT_RUN).
    # ~48 KB, so an entry of a large query is proven to land too.
    audit_sql="SELECT 'converge-selftest-$(date +%s%N)' -- $(head -c 49152 /dev/zero | tr '\\0' x)"
    audit_cmd="printf '%s' \\"$audit_sql\\" | sudo -n -u $RUN_USER ${INSPECT_SQL_PATH} $C"
    audit_field() { # <match> <field>: the newest matching entry's field
      journalctl -q -a -t ${INSPECT_JOURNAL_ID} "$1" -o cat --output-fields="$2" -n 1 2>/dev/null
    }
    if as_login "SSH_ORIGINAL_COMMAND='v1 converge-selftest $(printf '%s' "$audit_cmd" | base64 -w0)' ${INSPECT_SHELL_PATH} 2>&1 | grep -qx '${INSPECT_EXIT_TRAILER}0'"; then
      journalctl --sync
      sql_sha="$(printf '%s' "$audit_sql" | sha256sum | cut -d' ' -f1)"
      cmd_sha="$(printf '%s' "$audit_cmd" | sha256sum | cut -d' ' -f1)"
      sql_run="$(audit_field "INSPECT_SQL_SHA256=$sql_sha" INSPECT_RUN)"
      start_run="$(audit_field "INSPECT_COMMAND_SHA256=$cmd_sha" INSPECT_RUN)"
      recorded="$(audit_field "INSPECT_SQL_SHA256=$sql_sha" INSPECT_SQL_B64 | base64 -d 2>/dev/null)"
      if [ "$recorded" != "$audit_sql" ]; then
        echo "[!!] the audit holds no sql entry with exactly the query inspect-sql ran (or journalctl could not read it) — the box is not as designed" >&2
        inspect_fail=1
      elif [ -z "$start_run" ] || [ "$sql_run" = none ] || [ "$sql_run" != "$start_run" ]; then
        echo "[!!] the audit records the query under run '$sql_run', not its session's '$start_run' — the box is not as designed" >&2
        inspect_fail=1
      fi
    else
      echo "[!!] a SELECT through ${INSPECT_SHELL_PATH} failed, so the query audit was not tested" >&2
      inspect_fail=1
    fi
  else
    echo "[warn] ${INSPECT_ACCOUNT} cannot run a SELECT through inspect-sql: the database checks were skipped" >&2
  fi
else
  echo "[warn] $UNIT is not running: the database checks were skipped" >&2
fi
` +
    base.trailer +
    `as_inspect "journalctl -q -n 1 -u $UNIT" || echo "[warn] ${INSPECT_ACCOUNT} cannot read $UNIT's journal" >&2
if [ -f "$ACCESS_LOG" ]; then
  as_inspect "head -c 1 $ACCESS_LOG" || echo "[warn] ${INSPECT_ACCOUNT} cannot read $ACCESS_LOG" >&2
fi
` +
    base.verdict
  );
}

/**
 * The self-test of a box with no site (`./equin box enroll`): the same
 * denials of the account, from the same text, without a site's (its
 * credentials, its env file, its run user, its database). Loopback is probed
 * on `sshPort`, where sshd listens (a site's gateway port is not there to
 * probe), and systemd with a daemon-reload, which names no unit. A command
 * that does not run through `inspect-shell` at all fails here first, with
 * what it printed: on a new OS (sudo-rs, a newer systemd) that is where a
 * surprise shows, and the probes below only ever say "denied".
 * Needs `$INSPECT_USER`, `$INSPECT_CMD_USER`, `$INSPECT_SLICE` in scope.
 */
export function inspectBaseSelfTestSh(opts: { sshPort: number }): string {
  if (
    !Number.isInteger(opts.sshPort) ||
    opts.sshPort < 1 ||
    opts.sshPort > 65535
  )
    throw new Error(`inspectBaseSelfTestSh: ssh port ${opts.sshPort}`);
  const base = inspectSelfTestBaseParts(SCAN_PRUNE_BASE);
  return (
    `# ── 2. Self-test: as ${INSPECT_ACCOUNT}, each denial must hold.
` +
    base.asUserOpen +
    base.asUserClose +
    `# First, a command must RUN: through inspect-shell, in a sandbox unit, to its
# exit trailer, as an agent's will. What it printed is shown when it does not.
run_probe="$(systemd-run --quiet --wait --pipe --collect \\
  --unit="${INSPECT_SELFTEST_UNIT_PREFIX}$(date +%s%N)" \\
  --uid="$INSPECT_USER" --gid="$INSPECT_USER" --slice="$INSPECT_SLICE" \\
  --property=SupplementaryGroups="systemd-journal adm" \\
  /bin/bash -c "SSH_ORIGINAL_COMMAND='v1 enroll-selftest $(printf '%s' 'id -un' | base64 -w0)' ${INSPECT_SHELL_PATH}" </dev/null 2>&1)" || true
if ! printf '%s\\n' "$run_probe" | grep -qx '${INSPECT_EXIT_TRAILER}0' || ! printf '%s\\n' "$run_probe" | grep -qx "$INSPECT_CMD_USER"; then
  echo "[!!] a command through ${INSPECT_SHELL_PATH} did not run as $INSPECT_CMD_USER to its exit trailer. It printed:" >&2
  printf '%s\\n' "$run_probe" | sed 's/^/       /' >&2
  echo "       sudo here: $(sudo --version 2>&1 | head -n 1); systemd: $(systemctl --version 2>&1 | head -n 1)" >&2
  echo "enroll: tier 1 does not work on this machine (above)" >&2
  exit 1
fi
SSH_PORT=${sq(String(opts.sshPort))}
# Only a real test when something listens there: root connects first.
if (exec 3<>"/dev/tcp/127.0.0.1/$SSH_PORT") 2>/dev/null; then
  must_deny "reach sshd on loopback" "timeout 5 bash -c 'exec 3<>/dev/tcp/127.0.0.1/$SSH_PORT'"
else
  echo "[warn] nothing listens on 127.0.0.1:$SSH_PORT: the loopback denial was not tested" >&2
fi
must_deny "reach loopback over IPv6" "timeout 5 bash -c 'exec 3<>/dev/tcp/::1/$SSH_PORT'"
` +
    base.network +
    `must_deny "act through systemd" "systemctl daemon-reload"
` +
    base.sudoRoot +
    base.account +
    base.trailer +
    `as_inspect "journalctl -q -n 1" || echo "[warn] ${INSPECT_ACCOUNT} cannot read the journal" >&2
` +
    base.verdict
  );
}
