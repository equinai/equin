# box-link/link-key

The **link key**: what this computer reaches a deployed site's gateway with.
Design: [`research/2026-11-25-global-box-investigation-access.md`](../../../../../../../../research/2026-11-25-global-box-investigation-access.md)
§5 item 2. The box link's tunnels ([`link`](../link/CLAUDE.md)) and
[`host-query`](../../../host-query/CLAUDE.md)'s reads and writes only need the
box gateway's loopback port, so they log in as a box account whose key can do
exactly that — the deploy key (root) is left to deploy runs.

## The account (`core/`, installed by converge step 14)

`linkAccessConvergeSh({ publicKey, loopbackPorts })`, run by
[`framework/cli/deploy`](../../../../../../../framework/plugins/cli/plugins/deploy/CLAUDE.md)'s
converge on every deploy, idempotent:

- **`equin-link`** (`LINK_ACCOUNT`), a system account: no password (`*`, not
  locked — a locked account is refused key logins too), shell
  `/usr/sbin/nologin` (`LINK_SHELL`, re-asserted on drift), a root-owned home
  and `.ssh` (the account can write nothing, so its key line is the only one
  sshd reads for it).
- **Its key line** (`linkKeyLine`), content-compared through converge's `put`:
  `restrict,port-forwarding,permitopen="127.0.0.1:<p1>",permitopen="127.0.0.1:<p2>",…,permitlisten="127.0.0.1:1",command="/bin/false" ssh-ed25519 …`
  - `restrict` — no forwarding, PTY, agent, X11 or user rc; `port-forwarding`
    turns forwarding back on, local and remote.
  - One `permitopen` per deployment on the server (`linkPorts`: every row's
    `loopbackPort`, sorted, deduped) — never a wildcard, so no other loopback
    service (sshd, Postgres) is reachable. The literal is `TUNNEL_REMOTE_HOST`:
    sshd does no name lookup.
  - `permitlisten="127.0.0.1:1"` — `permitopen` limits only local forwards;
    without it a remote forward (`-R`) could bind any unprivileged loopback
    port on the box (a site's, during its restart). Port 1 is privileged, so
    no remote forward can succeed (OpenSSH ≥ 7.8; sshd_config untouched).
  - `command="/bin/false"`, through the nologin shell: a session that asks
    for a command runs nothing.

Why a forward to the loopback port needs its own key at all: there, a request
carrying no forwarding headers counts as the **owner** (it can stop backends).
So the key is as strong as the owner's session on every site of the server —
hence `main-only` below — but it can do nothing else on the box.

**Known limit:** a deployment added to a server after its last converge is not
permitted until it (or another site of the server) is deployed. The box link
forwards every deployment of the server through one tunnel, and sshd's refusal
of one forward (`administratively prohibited`) does not name the port, so the
whole server's link is `refused (forwarding-refused)` until then.

## The key (`server/`)

`deploy-link` (`LINK_KEY_NAMESPACE`), keyed by server id:

- **`main-only`** — the owner's power on a box; no worktree is handed main's.
  Listed in central's closed record (`secrets/central/internal/legacy-scope.ts`
  `KNOWN_MAIN_ONLY`), so a checkout editing its declaration to `readable` is
  refused.
- **`instance` scope**, like the deploy key and unlike the inspect key
  (machine): the key is minted and installed by the instance whose deploy key
  converges the box, and read by the instance that links it (main, for every
  real box). A server a worktree registered and deploys gets its own key in
  that worktree's overlay; a machine namespace would refuse its mint.
- **`ensureLinkKey(serverId)`** → `{ privateKey, publicKey }` — converge's
  call, the only writer (mints on first use). No create-if-absent in the
  store, so a minted key is written, read back, and the stored one returned.
  Deploy-app runs claim their whole server; only two hand-run CLI first
  converges can race, and converge re-reads the key after its script and
  warns if it lost (the next deploy repairs it).
- **`readLinkKey(serverId)`** → `set | missing`. **Never a fallback to the
  deploy key**: until the user deploys once, the box has no `equin-link`
  account, and every reader says "deploy the site once".
- **`resolveLinkTarget(serverId, { timeoutMs? })`** → `ready { target }` |
  `no-link-key` | `unverified` (no pinned host key: a link never learns one) |
  `not-found`. The one construction of the link's `SshTarget` (address, user
  `equin-link`, link key, pinned host key — `linkSshTarget`), shared by the box
  link and host-query so they cannot drift.

## The transport

`requestOverLink(target, port, { pathAndQuery, method?, jsonBody?, answerMs, maxAnswerBytes? })`
(server) sends one HTTP request to `127.0.0.1:<port>` on the box through the
`LinkTransport` host service, which the **machine** half provides (an `ssh`
child and a local socket need the computer):

1. `materializeHermetic` + `sshTunnelArgv(handle, [{ f.sock → port }], { logFile })`
   — a forward-only ssh whose diagnostics go to `ssh.log` in the session dir
   (`-E`), since the child is stopped by us once answered and a stopped
   child's captured stderr is lost.
2. Ready when `f.sock` appears (the `deploy.link-key.forward-socket` file
   watcher; ssh binds it only once authenticated) — or ssh exits first
   (`judgeEarlyExit`: its own words, or our deadline as `timeout`).
3. `fetch(url, { unix })` with an awake-time deadline; the body read up to
   `maxAnswerBytes` (past it: `body: null`, unread).
4. ssh stopped and reaped, the scratch dir removed.

The answer is `response { status, body }` | `no-answer { refused | timeout | closed }` |
`ssh-failed { failure: SshTunnelFailureKind }`. A connection that broke with no
answer is judged from ssh's log (`judgeBrokenRequest`): `open failed: connect
failed` is the site not listening (`refused`), `administratively prohibited`
is `forwarding-refused`, nothing named is `closed`. The request reaches the
install's gateway exactly as a `curl` on the box would, so `hostOnly` routes
(one proxy hop) answer it.

## The check (`machine/`, after converge)

`verifyLinkAccess(target, ports)` — from this computer, with the link key:

- each permitted port: a stdio forward (`ssh -W 127.0.0.1:<port>`, stdin at
  EOF) must open, or find nothing listening (right after a first converge
  nothing is) — `judgeStdioForward`;
- `true` must not run (`command-failed`, not success);
- `127.0.0.1:22` and `localhost:<first port>` must be `administratively
  prohibited`;
- a remote forward (`ssh -N -o ExitOnForwardFailure=yes -R …`, bounded to
  10 s) must be denied — `judgeRemoteForward`; still up at the bound means the
  box listened.

Answers `ok` | `not-as-designed { problems }` | `unreachable { failure }`.
Converge **warns on either, never fails**: the box is already converged, and
the usual causes are the box's sshd policy or the network, not the site.

Tests: `./equin test plugins/apps/plugins/deploy/plugins/box-link/plugins/link-key`.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Each server's link key (an instance-scoped, main-only secret — a forward reaches the gateway's loopback port, where an unforwarded request is the owner): readLinkKey(serverId) answers set or missing; ensureLinkKey(serverId) mints the pair on first use — converge's call, the only writer. resolveLinkTarget(serverId) builds the SSH target of the box's equin-link account (address, pinned host key, link key) or says why it cannot (no-link-key: deploy once; unverified; not-found), for the box link's tunnels and host-query alike. requestOverLink(target, port, request) sends one HTTP request to the box gateway's loopback port through the LinkTransport host service (the machine half provides it) and answers the response, no answer (refused / timeout / closed) or the classified ssh failure.
- Server:
  - Contributes: `host-service:deploy.link-key.transport` "deploy.link-key.transport"
  - Uses:
    - `apps/deploy/health.serverHealth`
    - `apps/deploy/servers._deployServers`
    - `apps/deploy/servers.derivePublicKey`
    - `apps/deploy/servers.generateEd25519Keypair`
    - `database.db`
    - `infra/secrets.getSecret`
    - `infra/secrets.setSecret`
  - Exports (types):
    - `LinkRequest`
    - `LinkRequestOutcome`
    - `LinkTargetResult`
    - `LinkTransportImpl`
  - Exports (values):
    - `ensureLinkKey`
    - `linkSshTarget`
    - `LinkTransport`
    - `readLinkKey`
    - `requestOverLink`
    - `resolveLinkTarget`
- Core:
  - Uses:
    - `apps/deploy/box-access.serviceAccountSh`
    - `infra/secrets.defineSecretNamespace`
    - `infra/ssh.TUNNEL_REMOTE_HOST`
  - Exports (values):
    - `LINK_ACCOUNT`
    - `LINK_KEY_NAMESPACE`
    - `LINK_SHELL`
    - `linkAccessConvergeSh`
    - `linkKeyLine`
    - `linkPorts`
- Cross-plugin:
  - Imported by:
    - `apps/deploy/box-link/link`
    - `apps/deploy/host-query`
    - `framework/cli/deploy`
- Machine:
  - Exports (types): `LinkAccessVerdict`
  - Exports (values): `verifyLinkAccess`
  - Register: `defineFileWatcher('deploy.link-key.forward-socket')`

<!-- AUTOGENERATED:END -->
