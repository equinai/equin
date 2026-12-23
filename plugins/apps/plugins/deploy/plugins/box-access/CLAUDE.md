# box-access

Agent access to a deployed site's box (its server), and to a machine that
hosts no site. Design:
[`research/2026-11-25-global-box-investigation-access.md`](../../../../../../research/2026-11-25-global-box-investigation-access.md),
[`research/2026-12-18-global-box-access-for-a-machine-without-a-site.md`](../../../../../../research/2026-12-18-global-box-access-for-a-machine-without-a-site.md).
Tier 1 is **read-only** and always open. Tiers 2 (site) and 3 (root) are
**windows** the user opens with a passkey (Touch ID, or the Mac password):
the permission `box.window`, which this plugin declares to
`auth/privileged-access`'s registry (`server/internal/windows.ts`) and the box
itself verifies.

**Investigating a box: `./equin box run '<command>'` / `./equin box sql '<sql>'`**
(`framework/cli/box`). **Changing it: `request_permission({ permission: "box.window", scope: { site, tier }, reason })`,
then `./equin box run --tier 2|3 …` / `./equin box sql --tier 2 …`.** Never the
deploy key.

## A server with no site

A machine the user owns that hosts no deployment (a home server) has the same
tiers 1 and 3, addressed **by server**: `./equin box run --server <name|id> …`
(tier 1), `request_permission({ permission: "box.window", scope: { server, tier: 3 }, reason })` then
`./equin box run --tier 3 --server <name|id> …`. Tier 2 is a site's run user:
it needs `site` (`box sql` too). Exactly one of `site` / `server` is given.

- **The window names the server, not a site.** Its statement's scope has **no
  `site` key** (canonical JSON holds no null: `{ server, tier: 3, taskId,
  notAfter }`); the grant's scope has no `site` and keeps `serverName` (the
  name when it was asked, never signed), and every sentence the user reads says "run commands as
  root on `<server>`". The gate accepts an absent `site` at tier 3 only, and
  records and journals the window's site as `-` (`NO_SITE`): a siteless
  record never matches a site's, nor the reverse. A `site` key that is
  present must still be a slug (null, a number: refused). A box whose gate
  predates this refuses a siteless statement ("names no site") and keeps
  accepting site-addressed ones.
- **Enrollment is a registry fact.** `box enroll` sets the server's
  `boxEnrolledAt` (servers) when it registers it, so the registry refuses a
  deploy key for it from then on and the Deploy app shows this plugin's
  **Box access** section (web: how agents reach it, the re-enroll command)
  in place of the SSH key flow, Verify and Check now.
- **The box base** (`boxBaseScript`, core): the site-free half of what
  converge installs, from the same generators — tier 1 (`inspectBaseConvergeSh`:
  the two accounts, `inspect-shell` / `-sandbox` / `-run`, the sudoers line,
  the slice, polkit, cron/at deny) and tier 3 (`windowBaseConvergeSh`: box-id,
  approvers and consumed changes, the gate, `window-shell`, root's key line),
  each followed by its self-test (`inspectBaseSelfTestSh`,
  `windowBaseSelfTestSh`). No tier 2, database, run user, Caddy or firewall.
  It first **refuses before changing anything** when the machine lacks what
  the install stands on, naming it (`enroll: …`): not root, no systemd, no
  cgroup v2, a missing command, `visudo -cqf` not working or refusing the
  account's sudoers line (Ubuntu 26.04 ships `sudo-rs`), no
  `@includedir /etc/sudoers.d`, sshd's `PermitRootLogin no` (it says to set
  `forced-commands-only`), `PubkeyAuthentication no`, or an sshd config
  `sshd -T` cannot read back (asked per account, `-C user=…`, so a
  `Match User` block counts). sudo-rs's own `/etc/sudoers-rs` is the file
  checked when it exists. After the first probe ran at all (the generators'
  own control, a `converge:` line when it cannot), the self-test runs a
  command through `inspect-shell` and prints what it printed when tier 1
  does not work (`enroll: tier 1 does not work on this machine`); its two
  whole-host scans for sandbox leaks skip network mounts (a site's converge
  scans as it always did). A failure after the install started leaves what
  was written. The caller holds the box's deploy lock
  (`flock -o /run/equin-box.lock`).
- **Converge is the same generators.** `inspectAccessConvergeSh`,
  `inspectSelfTestSh`, `windowAccessConvergeSh` and `windowSelfTestSh`
  interleave the base parts with the site's (`inspectSiteParts`: `inspect-sql`,
  its sudoers line, the ACLs; the tier-2 account, `site-sql`) in the order
  they always had: the split changed no byte of a site's converge script.
  `PUT_HELPER_SH` (the `put` / `staged` helpers both scripts write files
  through) lives here in core.
- **Enrolling: `./equin box enroll <name> --host <address> --user <login>`**
  (`framework/cli/box`). The **user** runs it once, in their own terminal,
  from main's checkout: it registers the server (no deploy key, ever: no
  standing root login; a server that already holds one is refused — converge
  owns its box access and its host-key pin), mints the tier-1 and tier-3 keys, generates the base
  script from main's approvers (refused while main has no primary passkey),
  copies and runs it through the user's own `scp` / `ssh -t … sudo` (their
  key's passphrase and their password go to those programs' prompts; equin
  reads neither; it refuses to run without a terminal or outside main's
  checkout — an accident guard, like the rest: what actually stops an agent
  is the passphrase and the sudo password it does not have), then checks from
  the Mac: the host key is pinned from the line the user's own `known_hosts`
  holds (a host presenting another key fails the pin; learned on first use
  only when their file has none, and it says so), a tier-1 command runs, and
  root's key answers `no-window` (a command that RAN is reported as danger).
  The health row it writes carries the pin and the platform, and no
  `checkedPublicKey` (the server has no deploy key to verify).
- **Updating later: `./equin box enroll <name>`** (no `--user`), by an agent
  inside an open tier-3 window on that server: the same script, sent on stdin
  and run as root under the lock, so an update is one Touch ID approval. The
  gate journals a command, not its stdin: the command carries the script's
  sha256 and runs nothing else (`sha256sum -c`), so the journal names which
  script ran. (Any tier-3 command may read its stdin; root is root.)
- **Sending a file: `./equin box run --tier 3 --stdin '<command>' < file`**,
  tier 3 only (the CLI refuses the others). Same pattern: the command sent
  carries the input's sha256 and runs the caller's command only once the bytes
  that arrived match it (`verifiedInputCommand`, `framework/cli/box`).
- What an agent is told to type names the server by **id**
  (`--server srv-…`, the opened turn's `server="…"`): a registry name may
  hold a space or a quote. Sentences use the name.
- Its record is read on its **server page** (the Agent access section,
  `box-access/audit`, the same read a site's tab makes, keyed by server), and
  `box-os` judges it as a server that hosts no site (`no-site` scope: nothing
  only a deploy installs is expected).

## Tiers 2 and 3: windows

| Tier | Account (key) | Can do |
|---|---|---|
| 2 | `equin-site-<site>`, one per site (`deploy-site` key) | `sudo -u svc-<site> …` (anything as that site's run user: its files, its database through `site-sql` as the site's own role), `sudo systemctl restart\|stop\|start equin@<site>[.service]` — nothing of another site on the same box |
| 3 | `root` (`deploy-root-op` key) | anything |

**One tier-2 account per site** (`siteAccount(site)`, core). Its sudoers file
(`/etc/sudoers.d/equin-site-<site>`) names only its own run user, its own unit
and the gate with **both** arguments fixed (`window-gate 2 <site>`), and its key
is forced into `window-shell 2 <site>`; the gate refuses a statement whose
`scope.site` is not that site. So a window signed for one site cannot act as
another site on the same box. The name must fit Linux's 32 characters: tier 2
needs a composition name of at most 21 (converge refuses a longer one).

**Opening one.** The agent calls `request_permission` for `box.window` (MCP, main only; one box
window per conversation; 60 min default, 12 h cap). The grant's card (in the
transcript, the bell, Settings → Permissions) shows it; **Approve** signs
the `box.window` statement (`scope: { server, site, tier, taskId, notAfter }`;
no `site` for a server-addressed root window)
with a primary passkey — never a click, even before main has a passkey (the
first Approve makes one). Main checks the signature too, then stores the
statement and the assertion on the grant (`statement`, `assertion`) and wakes
the agent with how to use it.

**Using it.** `./equin box run --tier N` reads the open grant from main's DB
(`readBoxWindow`) and sends `w1 <conversation> <grant> <b64 command> <b64 auth>`
as the key's remote command (tier 2 logs in as the site's own account). Both
keys are forced into `window-shell` (`restrict`; `window-shell 2 <site>` /
`window-shell 3`), which asks **`window-gate`** (python3 + openssl, root: tier
3 directly, tier 2 through
`equin-site-<site> ALL=(root) NOPASSWD: window-gate 2 <site>`). The
gate re-verifies the signature on **every** command, against
`/etc/equin/approvers` (main's passkeys, written by converge):

1. the credential is a `primary` with the statement's rpId;
2. `kind = box.window`, `uses = window`, `v = 1`, the request's grant id;
3. `scope.server` is `/etc/equin/box-id`, `scope.tier` the key's tier,
   `scope.site` the account's site (tier 2; tier 3 records the statement's,
   or `-` when it names none),
   and `requestedBy.conversationId` the request's conversation;
4. `issuedAt` at most 5 min ahead, `expiresAt` in the future, at most 12 h after
   `issuedAt`, and `scope.notAfter = expiresAt`;
5. client data: `webauthn.get`, challenge = sha256(statement bytes), origin =
   the statement's (whose host is the rpId), not cross-origin; authenticator
   data: rpIdHash, UP and UV;
6. the ES256 signature over authenticatorData ‖ sha256(clientDataJSON)
   (`openssl dgst -verify`);
7. its record in `/var/lib/equin/windows/<grantId>` (root, 0700): absent → it
   opens (recorded, and a `systemd-run` timer closes it at `expiresAt`);
   `open` for this tier, site and conversation → runs; `closed` → refused. A grant
   id is a nonce: once closed (or closed before its first use) it never opens.
   Records (an approver change's nonce too) are pruned 13 h after they were
   written, past any statement's life.

The gate journals every command (`SYSLOG_IDENTIFIER=equin-window`, written as
root: `WINDOW_COMMAND_B64`, grant, tier, site, conversation) before `window-shell`
runs it (`bash -c`, 600 s, 16 MB stdout), and every refusal. `window-shell`
adds an end entry and the `@@equin-window-exit <code>` trailer. `site-sql`
journals each query whole (64 KB at most) before it runs. A refusal prints
`no-window: <why>`; the CLI names the `request_permission` call to make
(`boxWindowAsk`).

Every entry of one command carries its **run id** (`WINDOW_RUN`, spelled as
tier 1's `INSPECT_RUN`: the `window-shell` process's `<boot>-<pid>-<start>`)
and its login scope (`WINDOW_SCOPE`). The gate reads it from the process
tree as root (the nearest `window-shell` of root or a site account above
it), never from the request; `window-shell`'s end entry is its own;
`site-sql` walks up to the same `window-shell` (`windowRunSh`). The site's
**Agent access** tab (`audit`) reads `equin-inspect` and `equin-window`
together and pairs them by it; writers are checked by journald's `_UID`
(root for the gate, the site's account or root for the end, a run user for a
query).

**Closing.** Main closes the grant (`release_permission`, the session ending,
the time running out, the user's Close now); every close emits
`privilegedAccess.grantClosed`, and `box-access.window-close` sends
`close <grantId>` through the tier-3 key (its forced command closes without a
window; retried while the box is unreachable; a site's tier-2 account may
close only its own site's open window). The box's own timer closes it
at `expiresAt` regardless. When a site's last open tier-2 window closes, the
gate ends that site's `equin-site-<site>` logind sessions (`loginctl
terminate-user`), which takes their `sudo -u svc-<site>` children with them.

**What it does not stop.** The window is bound to a conversation id the client
names, and both keys and the assertion are readable by any agent on this Mac
(`query_db` reads `privileged_grants`): a deliberate agent could run commands
in another conversation's open window — the same bar as main's write tokens
(accidents become refusals, not a hostile agent). A process detached as root
(tier 3) or as the run user by other means than the session outlives its
window. Recovery passkeys (`recovery` lines) cannot open windows.

**Approver changes.** `/etc/equin/approvers` is written by converge from
main's `privileged_approvers`, and kept current between deploys by main: every
`approvers.change` main applies (a passkey added or removed, signed by a
primary or the `recovery` passkey) emits `privilegedAccess.approversChanged`,
and `box-access.approvers-push` sends every unexpired change, oldest first, to
each server with a tier-3 key and a pinned host key as
`approvers <b64 auth JSON>` (`encodeApproversChange`). `window-shell 3` routes
it to the gate; the tier-2 accounts cannot send one. The gate:

1. takes `v = 1`, `kind = approvers.change`, `uses = once`, a grantId
   `nonce-<32 hex>`; a nonce it already applied answers `ok already` and
   changes nothing (checked before the signature: its signer may be gone);
2. `issuedAt` at most 5 min ahead, `expiresAt` in the future and at most 1 h
   after `issuedAt` (`APPROVERS_CHANGE_TTL_MS`, the same bound main holds);
3. refuses a change issued before the last one it applied (the
   `approvers-applied` watermark in the state dir), so a late or replayed
   earlier change cannot undo a later one;
4. checks the passkey as for a window (steps 5 and 6 above), from a `primary`
   or `recovery` line;
5. applies `scope` (`add` / `remove`, base64url tokens): a remove of a line it
   lacks is a no-op, an add identical to a line it has is a no-op, an add whose
   credential is there with another role, site or key is refused; at least one
   `primary` must remain and at most `APPROVERS_MAX` lines. The watermark is
   raised first (a crash after it leaves this same change acceptable: the
   check is strict), then the file is replaced atomically (comment lines
   kept) and the nonce recorded (pruned with the window records); it journals
   `WINDOW_EVENT=approvers-change` (nonce, signer, added, removed) and prints
   `ok applied <nonce>`.

The nonce and token patterns are privileged-access core's
(`APPROVERS_CHANGE_NONCE_RE`, `PASSKEY_TOKEN_RE`): main's schema holds them
too, so main never applies a change every box would refuse.

**Converge and the changes.** Converge reads main's approvers and the
unexpired changes main applied in one read-only snapshot, writes the file
from the approvers, and marks every one of those changes as taken: its nonce
record (`applied <time> converge`, as the gate writes one) and the watermark
raised to the newest one's issuedAt, never lowered. It does so under the
gate's own lock (`flock` on `/var/lib/equin/windows/.lock`), so a gate run
applying a change cannot interleave with it. Without the marks, an earlier
change still unexpired (add X) could be replayed by anyone holding the tier-3
key after a later one (remove X) reached the box only through converge's
file, and main never pushes that later one again. Main refuses a change
issued before the newest it applied, so every change after converge's
snapshot is at or above the watermark.

**What a signed change exposes.** A signed `approvers.change` can be applied
on any box for up to 1 h after it was issued. The box does not repeat main's
other checks (the new passkey's registration, its label, whether the passkey
to remove exists): it trusts the signature. So a signed change body (the
statement with its assertion) must never be logged or shown anywhere an
agent reads it before it expires. A remove of a line the box lacks stays a
no-op on purpose: converge may have written the file without it first.

Each push run sends every deliverable change, so a retry or a collapsed run
is the same run. A server stops at its first refusal (order matters) and the
job fails naming it; a box whose gate predates approver changes answers
`no-window` and needs a deploy. A box unreachable until a change expires
learns it at its next deploy.

The very first passkey still reaches a box only by a deploy: it is trusted on
first use, and the tier-3 key is readable by any agent on this Mac, so the box
must never accept an approver nobody it already trusts signed.

**Self-test (step 13).** Without a window, and with a forged one, neither
`window-shell 2 <site>` (as `equin-site-<site>`) nor `window-shell 3` runs a
command; `equin-site-<site>` has no sudo as root beyond its lines, may not run
the gate for another site, and cannot act as any other `svc-*` run user. An approved window needs the user's
passkey, which converge never has: that path is tested here
(`window-gate.test.ts`, real signatures through the real script).

## The account is the guard

Converge (`framework/cli/deploy`, steps 10 and 11) installs it on every deploy,
from `inspectAccessConvergeSh` / `inspectSelfTestSh` (core):

- **`equin-inspect`**, a system account with no password. It joins
  `systemd-journal` (every unit's journal) and `adm` (`/var/log`).
- **Its key** has the line
  `restrict,command="/usr/local/lib/equin/inspect-shell" ssh-ed25519 …`.
  - `restrict` allows no forwarding, no PTY and no user rc.
  - **Its home is root's** (755, every file in it root-owned), so it can
    neither rename `~/.ssh` to swap in a key without the forced command nor
    plant a `~/.bashrc`. Ubuntu's bash sources `~/.bashrc` for an sshd
    command, so a planted one could shadow `logger` in the audit.
- **No cron or at jobs.** The account is listed in `/etc/cron.deny` and
  `/etc/at.deny`, and converge fails if an `allow` file lists it. A cron job
  runs in `cron.service`, outside the account's slice, so it would escape the
  IP block, the bounds and the audit.
- **`inspect-shell`** (the forced command):
  - It first re-executes itself under `env -i` (fixed `PATH`, no inherited
    functions).
  - It refuses unless `/proc/self/cgroup` is under `user-<uid>.slice`, the
    only place its limits hold.
  - It decodes the `v1 <conversation> <base64>` request (`encodeInspectRequest`).
  - It reads its **run id**: `<boot id>-<pid>-<start time>`, its own process
    identity (`inspectRunSh`). Every entry of the session carries it as
    `INSPECT_RUN`, so the audit pairs them by it, never by journald's
    `_SYSTEMD_SESSION` (sometimes dropped) or the command's hash.
  - It writes a journald entry (`SYSLOG_IDENTIFIER=equin-inspect`) with the
    run, the conversation, the command's sha256 and its base64. If that write
    fails, it refuses to run the command.
  - It then execs into `sudo -n inspect-sandbox <run> <conversation> <b64>`
    (below): no command runs in the login session.
- **Every command runs in its own sandbox** (`inspect-sandbox`, root, the
  account's one sudoers line to root, `/etc/sudoers.d/equin-inspect`). It
  starts the system unit `equin-inspect-run-<run>.service` in the account's
  slice, as **`equin-inspect-cmd`** (never the login account), with
  `INSPECT_SANDBOX_PROPERTIES`:
  `ProtectSystem=strict` (every path read-only but `/dev`, `/proc`, `/sys`:
  `/run/lock`, `/var/crash`, `/run/user/<uid>`, the home and any other
  world-writable dir), `PrivateTmp=yes` (its own `/tmp` and `/var/tmp`, the
  only scratch, removed when the unit stops), `/dev/shm` and `/dev/mqueue`
  read-only, `/run/user` inaccessible, `RemoveIPC=yes`, `LimitCORE=1` (no
  apport report left in `/var/crash`), `RuntimeMaxSec=180`. None of
  them implies `NoNewPrivileges`, so `sudo … inspect-sql` works inside.
  - It trusts no argument: the run must be the process that called sudo
    (`inspect-shell`, exec'd into it: same pid and start time), from a login
    session of the account (`session-<n>.scope`, or converge's self-test
    `equin-inspect-selftest-<n>.service`). A command inside a sandbox, or a process the user
    manager started, cannot start one under another session's run.
  - The unit runs `inspect-run`: the command with `bash -c` under a 120 s
    timeout, a 16 MB stdout cap and `ulimit -f` 64 MB, its scratch in the
    private `/tmp`; then the end entry (exit code, duration, bytes, the run
    and scope the root helper set) and `@@equin-inspect-exit <code>` on
    stderr. The session exits 0, so a command's own non-zero exit keeps its
    stdout.
  - When the command's main process exits, the unit stops and takes every
    process left in it (a detached one too) and its `/tmp` with it.
  - **Why a second account.** A process of the same uid outside the unit
    exposes the host's root through `/proc/<pid>/root` (a cwd or fd taken
    there outlives the process): the login session's `inspect-shell` and its
    children, the account's user manager. `equin-inspect-cmd` never logs in
    (no home, `nologin`), so every process of its uid is inside a sandbox
    unit. It holds the read grants: `systemd-journal`, `adm`, the ACLs and the
    `inspect-sql` sudoers line; it is in `cron.deny` / `at.deny` and the
    polkit rule. The login account runs only fixed code: its sudoers line is
    the one to `inspect-sandbox` (its groups and any ACL a box converged
    before the sandbox gave it stay, unused). Converge's self-test probes as
    the command account run in the same sandbox properties, so no process of
    that uid is ever outside one.
  - **No service manager.** Every account an installer creates goes through
    `serviceAccountSh` (`core`), which masks its `user@<uid>.service`: a login
    would otherwise start `systemd --user` and whatever the machine's packages
    enable for every user (on a desktop, 32 of the login account's 64 tasks).
    Never for a person's account or one running equin itself. Check:
    `box-access:service-account`.
  - Limits: concurrent commands share the uid, so one can reach another's
    private `/tmp` while both run (private to the account's commands, gone
    when each ends); the kernel keyring (`keyctl @u`, a few KB of quota) is
    the account's across commands until reboot (only seccomp would close it,
    and that implies `NoNewPrivileges`, which breaks sudo). On a box with
    several sites, each site's `inspect-sql` line and ACLs move to the
    command account at that site's own next converge.
- **The account's slice** (`user-<uid>.slice.d/50-equin-inspect.conf`):
  `IPAddressDeny=any`, CPU 50 %, 512 MB, 64 tasks.
  - With no IP, the account cannot reach the gateway's loopback port, where an
    unforwarded request counts as the **owner** (it could stop backends).
  - It cannot reach anything else either.
  - Unix sockets (journald, Postgres through `inspect-sql`) still work.
- **A polkit rule** refuses the account every action. `systemctl restart` and
  the like need no password prompt to fail.
- **ACLs** (for `equin-inspect-cmd`), each set by the path's owner (`runuser -u caddy|svc-<c>`), never
  by root, which could follow a symlink the owner planted. They give it read
  on the edge access log's dir, with a default ACL so
  rolls inherit it. The site block writes the log `mode 0640`, because a 0600
  file would mask the entry. They also give it `--x` on the data dir and `r-X`
  on `data/logs`. The Postgres cluster and the sockets stay the run user's.
  The `--x` means a world-readable file under the data dir (0644 under the
  unit's default umask) is readable by path. That is app state, never a
  secret: credentials are systemd's, and the secrets store is 0600.
- **The database:** one sudoers line,
  `equin-inspect-cmd ALL=(svc-<c>) NOPASSWD: /usr/local/lib/equin/inspect-sql <c>`,
  checked by `visudo` before it lands. `inspect-sql`, run as the run user:
  - **It records the query.** It takes at most 64 KB of SQL (bigger is
    refused, measured on the bytes read, so every query is recorded whole) and journals it before
    anything else: an `sql` entry with the composition, the SQL's sha256,
    size and base64, and the run. If that write fails, the SQL does not run.
    The run is read from the process tree: the nearest ancestor that is
    `inspect-shell` run by the inspect account. Never from its env or argv,
    which the command chooses, so a query can name only its own session's
    run, or `none` (a detached process, a probe outside a session). It also
    records its cgroup (`INSPECT_SCOPE`): a detached process stays in its
    login's `session-<n>.scope`, so the tab pairs a `none` query with its
    session by scope. The entry is written as the run user, so the audit
    flags one the inspect account wrote itself (on that query, not on the
    command it joined).
    Limit: a session can relay queries for another one that writes into it
    (a FIFO it reads for its 120 s); they are recorded under the relaying
    session, whose own command shows the relay.
  - It finds psql in the running release's extraction and the socket in the
    unit's private `/tmp` (`/proc/<MainPID>/root/tmp/sgs-*`).
  - Its run is the sandbox unit it runs in (the unit's name, which only root
    gives). Outside one (the self-test's direct probes) it walks up to an
    `inspect-shell`, which now execs into sudo, so it records `none`.
  - It re-asserts the role `equin_inspect` whenever its attributes, its
    settings (role-wide or `IN DATABASE`) or the database's `TEMP` grant
    differ from the expected ones. The role may `ALTER` its own settings, and
    those would persist. The expected role:
    - `pg_read_all_data`, which can read every table (the user's choice,
      PII included);
    - `default_transaction_read_only`;
    - `temp_file_limit` 64 MB, which only a superuser can raise, so it is a
      real bound;
    - a 30 s `statement_timeout` and `work_mem` 16 MB, which are defaults
      only: the SQL may `SET` them for its session;
    - `CONNECTION LIMIT 2`;
    - no `TEMP` on the database for `PUBLIC`.
  - It runs the SQL with `psql -c` as that role.
- **No backslash.** The release cluster is `trust`-authenticated, so a psql
  meta-command (`\c - <superuser>`) would reconnect as the superuser. Every
  meta-command starts with `\`, so any backslash is refused. `pg_hba` is
  untouched.
- **One query at a time per site.** A `flock` on a file in the data dir,
  which the account cannot write, serializes the calls. It is opened for
  reading (the sandbox sees the data dir read-only); converge creates it as
  the run user. Before and after
  each one, the superuser terminates every `equin_inspect` backend. Once psql
  is gone, any backend left is a leftover, whatever the SQL renamed itself to
  or however it raised its timeouts.
- **What "read-only" still allows in the database.** SQL can turn off
  `default_transaction_read_only` for its session, but the role holds no
  write privilege on any table. What stays possible, within the 100 s and two
  connections:
  - `NOTIFY` on a channel;
  - taking an advisory lock;
  - holding a table's AccessShare lock, which delays a migration's DDL.
  The query's cost lands on the site's Postgres, not the account's slice.

**The self-test (step 11)** runs each probe as the account, in its slice,
through `systemd-run`, so it behaves exactly like an SSH session.
- **A positive control comes first**: a probe must run as the account, inside
  its slice. If it can't, the converge fails, because a probe that never ran
  would let every denial "hold".
- **Every denial must hold**, or the converge fails:
  - credentials, the env file, loopback and the network, systemd;
  - sudo as root, or anything else as the run user;
  - writing its scripts, its home or its key;
  - **the sandbox**: a probe run through `inspect-shell`, as an agent's
    command is, writes a marker into its `/tmp` (the positive control), the
    world-writable dirs by name, every dir it finds writable, and each of
    those through every process's `/proc/<pid>/root`, and tries to start a
    sandbox from inside one. Root then finds every copy of the marker on the
    host: any outside another running command's private tmp fails the
    converge (and is removed), as does the run's own private `/tmp` still
    being there;
  - installing a cron job;
  - reaching loopback over IPv6. The IPv4 loopback check runs only when root
    can connect there first, so it is never a test that passes vacuously;
  - a `\c` reconnect, or a privileged or writable role;
  - **the query audit**: a marked `SELECT` run through `inspect-shell`, as an
    agent's would be, must leave an `sql` entry holding exactly that query
    and the session's own run id.
- **The grants only warn** when missing: the journal, the access log, and a
  `SELECT`.

## The keys

Each tier has a key per server, all **machine-scoped**, worktree-**readable**
(`readTierKey(tier, serverId)`, minted by converge's `ensureTierPublicKey`):
`deploy-inspect` (tier 1), `deploy-site` (tier 2), `deploy-root-op` (tier 3).
Tiers 2 and 3 run nothing without a signed window, so holding their keys costs
nothing. Converge owns root's tier-3 line by its comment
(`equin-root-op-<serverId>`) and keeps every other line of root's
`authorized_keys` byte for byte.

Each server's inspect key is a **machine-scoped**, worktree-**readable**
secret (`deploy-inspect`, `INSPECT_KEY_NAMESPACE`). Unlike the deploy key
(instance-scoped and main-only: a worktree is never handed it), any checkout's
agent reads the same value; `./equin box` reads it as its own checkout. A worktree-minted key in an overlay
would be invisible to the other agents, and the next converge from main would
replace it on the box.

- **`ensureInspectPublicKey(serverId)`** (server) is converge's call. It mints
  the key on first use, and nothing else writes it.
- **`readInspectKey`** answers `set` or `missing`. `./equin box` refuses on
  `missing`, and the next deploy fixes that.

The inspect account's slice has no IP, so it cannot reach the gateway's
loopback port. What does — the box link, host-query — uses the fourth key,
the **link key** ([`box-link/link-key`](../box-link/plugins/link-key/CLAUDE.md):
the `equin-link` account, forwards to the deployments' loopback ports only,
main-only). Neither is the deploy key.

## The audit

The box is the record:
- `journalctl -t equin-inspect -o json`: one start and one end entry per
  command, and one `sql` entry per query `inspect-sql` ran, all of a session
  sharing its `INSPECT_RUN`. Entries from a box converged before the run id
  carry none and no queries (the Agent access tab says so on such a row);
- sshd's `Accepted publickey for equin-inspect`;
- sudo's line for every `inspect-sql`.

The account can add entries with `logger`, but it can't remove any. So the
record is complete, though it could contain fakes. A process the command
detaches (`setsid`, `nohup`) dies with its sandbox unit, when the command's
main process exits (at most `RuntimeMaxSec` after the start). One limit: journald
rate-limits per unit (a login's session scope included), and `logger` still
exits 0 when an entry is dropped. A burst could therefore lose entries, and a
command can cause one on purpose (logging past the burst limit from its own
session, then running its query): the query runs unrecorded. journald logs
"Suppressed N messages from session-N.scope", and sshd's and sudo's own
lines still show the sessions.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: A server enrolled for box access (`./equin box enroll`) gets a Box access section on its page in place of the SSH key panel (which is not offered for it): that it holds no deploy key by design, how agents reach it (read-only as equin-inspect, root only inside a window approved with Touch ID) and the command to re-enroll it. Each server's box-access keys (machine-scoped secrets): readTierKey(tier, serverId) answers set or missing; ensureTierPublicKey mints a tier's pair on first use and answers its authorized_keys line — converge's call, the only writer (tier 1 inspect, 2 each site's equin-site-<site>, 3 root's forced window-shell). Declares the box.window permission (auth/privileged-access's registry; asked with request_permission, main only): a tier-2 or tier-3 window on a site's box, or a tier-3 one on a server that hosts no site — the user signs it with a passkey and the box verifies it; readBoxWindow reads a conversation's open one as ./equin box sends it. A window closing on main is closed on the box too (box-access.window-close, through the tier-3 key), and an approver passkey added or removed on main is applied on every box (box-access.approvers-push: the box verifies the signed approvers.change itself).
- Web:
  - Contributes: `ServerDetail.Section` "Box access" → `EnrolledAccessSection`
  - Uses:
    - `apps/deploy/servers.ServerDetail`
    - `primitives/css/badge.Badge`
    - `primitives/css/spacing.Stack`
    - `primitives/css/text.Text`
    - `primitives/relative-time.RelativeTime`
    - `primitives/setup-steps.StepCommand`
    - `primitives/setup-steps.StepNote`
- Server:
  - Contributes:
    - `privileged-access.permission` "box.window"
    - `trigger` "box-access.approvers-push"
    - `trigger` "box-access.window-close"
  - Uses: 21 symbols — full list in [REFERENCE.md](./REFERENCE.md)
    - `auth/privileged-access` ×9
    - `apps/deploy/servers` ×3
    - `database` ×2
    - `infra/secrets` ×2
    - `apps/deploy/deployments._deployDeployments`
    - `apps/deploy/health.serverHealth`
    - `infra/events.Trigger`
    - `infra/jobs.defineJob`
    - `infra/ssh.sshRun`
  - Exports (types):
    - `BoxTier`
    - `BoxWindowScope`
  - Exports (values):
    - `BOX_WINDOW_RELEASE`
    - `boxWindow`
    - `boxWindowAsk`
    - `boxWindowPlace`
    - `BoxWindowScopeSchema`
    - `ensureInspectPublicKey`
    - `ensureTierPublicKey`
    - `readBoxWindow`
    - `readInspectKey`
    - `readTierKey`
    - `tierKeyComment`
  - Register:
    - `defineJob('box-access.window-close')`
    - `defineJob('box-access.approvers-push')`
- Core:
  - Uses:
    - `auth/privileged-access.APPROVERS_CHANGE_NONCE_RE`
    - `auth/privileged-access.APPROVERS_CHANGE_TTL_MS`
    - `auth/privileged-access.APPROVERS_MAX`
    - `auth/privileged-access.PASSKEY_TOKEN_RE`
    - `infra/secrets.defineSecretNamespace`
  - Exports (types):
    - `BoxApprover`
    - `BoxBaseOptions`
    - `ConsumedApproverChange`
    - `ReleasePostgres`
    - `ServiceAccount`
    - `WindowAuth`
  - Exports (values):
    - `BOX_ACCESS_LIB_DIR`
    - `BOX_APPROVERS_PATH`
    - `BOX_BASE_SUMMARY`
    - `BOX_ID_PATH`
    - `boxBaseScript`
    - `encodeApproversChange`
    - `encodeInspectRequest`
    - `encodeWindowClose`
    - `encodeWindowRequest`
    - `INSPECT_ACCOUNT`
    - `INSPECT_COMMAND_ACCOUNT`
    - `INSPECT_DB_ROLE`
    - `INSPECT_EXIT_TRAILER`
    - `INSPECT_JOURNAL_ID`
    - `INSPECT_KEY_NAMESPACE`
    - `INSPECT_LIMITS`
    - `INSPECT_PHASES`
    - `INSPECT_RUN_PATH`
    - `INSPECT_RUN_UNIT_PREFIX`
    - `INSPECT_SANDBOX_PATH`
    - `INSPECT_SHELL_PATH`
    - `INSPECT_SQL_PATH`
    - `inspectAccessConvergeSh`
    - `inspectPolkitRule`
    - `inspectRunScript`
    - `inspectSandboxScript`
    - `inspectSelfTestSh`
    - `inspectShellScript`
    - `inspectSliceDropIn`
    - `inspectSqlScript`
    - `NO_WINDOW`
    - `PUT_HELPER_SH`
    - `ROOT_OP_KEY_NAMESPACE`
    - `serviceAccountSh`
    - `SITE_ACCOUNT_PREFIX`
    - `SITE_KEY_NAMESPACE`
    - `SITE_SQL_PATH`
    - `siteAccount`
    - `splitInspectStderr`
    - `WINDOW_EXIT_TRAILER`
    - `WINDOW_GATE_PATH`
    - `WINDOW_JOURNAL_ID`
    - `WINDOW_LIMITS`
    - `WINDOW_SHELL_PATH`
    - `WINDOW_STATE_DIR`
    - `windowAccessConvergeSh`
    - `windowSelfTestSh`
- Cross-plugin:
  - Uses tokens: `ui/tokens/shadow --shadow`
  - Imported by:
    - `apps/deploy/box-access/audit`
    - `apps/deploy/box-link/link-key`
    - `apps/deploy/box-os`
    - `framework/cli/box`
    - `framework/cli/deploy`
- Exemptions:
  - Exempts itself from:
    - `paths:no-hardcoded-paths` — `core/internal/window-gate.ts`, `core/internal/window-scripts.ts` (sanctioned)
    - `python/no-system-python` — `core/internal/window-gate.ts` (sanctioned)
- Sub-plugins:
  - **`audit`** [exempt] — Agent access tab of a site's page, and the same record as an Agent access section of a server's page (shut by default; how a server that hosts no site, enrolled with ./equin box enroll, is read)…

<!-- AUTOGENERATED:END -->
