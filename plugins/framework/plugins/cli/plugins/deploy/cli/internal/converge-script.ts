/**
 * The converge script: the whole convergent host state for one deployment, as
 * one idempotent shell script generated from the deployment row.
 *
 * It lives here rather than in `converge.ts` for one reason: a ~200-line shell
 * template whose only execution path is a remote host 15 minutes and a 100MB
 * round trip away is a template whose typos are discovered in production.
 * Everything in this file is a pure function of plain values, so
 * `converge-script.test.ts` can `bash -n` the result and exercise
 * {@link PUT_HELPER_SH} against real files.
 *
 * ### The idempotence contract
 *
 * Two properties, and the second depends on the first:
 *
 * 1. **No step claims `[=]` without having compared.** Every generated file
 *    lands through `put`, which replaces the target only when the bytes differ
 *    — so an unchanged file keeps its old mtime, and the `[=]`/`[~]` in the log
 *    is derived rather than asserted. The steps that are not file writes (the
 *    packages, Caddy's reload, ufw) read the host's own state first for the
 *    same reason.
 * 2. **The restart is gated on the host's state, not on this run's memory.** It
 *    fires when the RUNNING process predates its configuration — which is a
 *    no-op on an unchanged host, and still repairs the install when a previous
 *    converge wrote a new `env` and died before restarting it.
 *
 * Design: `research/2026-07-31-deploy-converge-idempotence.md`, amending D3 of
 * `research/2026-07-29-global-composition-production-deployment.md`.
 */
import { REMOTE_SCRIPT_STRICT_SH } from "./remote-preamble";
import { HOLD_ROUTE_PREFIX } from "@plugins/infra/plugins/health/plugins/backend-held/core";
import { dirname } from "node:path";
import {
  CADDY_SITES_DIR,
  INSTALL_ROOT,
  REMOTE_SCRIPT_SHEBANG,
  SYSTEMD_INSTANCE,
  UNIT_TEMPLATE_PATH,
  currentAppPath,
  deriveInstall,
  listenAddress,
  type DeploymentEdge,
  type InstallLayout,
} from "@plugins/apps/plugins/deploy/plugins/deployments/core";
import { envName } from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import { HOST_ONLY_PREFIX } from "@plugins/apps/plugins/deploy/plugins/analytics/plugins/host-only/core";
import {
  inspectAccessConvergeSh,
  inspectSelfTestSh,
  PUT_HELPER_SH,
  serviceAccountSh,
  windowAccessConvergeSh,
  windowSelfTestSh,
  type BoxApprover,
  type ConsumedApproverChange,
  type ReleasePostgres,
} from "@plugins/apps/plugins/deploy/plugins/box-access/core";
import { linkAccessConvergeSh } from "@plugins/apps/plugins/deploy/plugins/box-link/plugins/link-key/core";
import { LEGACY_IDS } from "@plugins/framework/plugins/product-name/core";
import {
  rebootWindowConvergeSh,
  ubuntuProConvergeSh,
} from "@plugins/apps/plugins/deploy/plugins/box-os/core";

/**
 * The Postgres a release runs: the cluster's superuser, and its port — the
 * launcher sets no `PG_PORT` on a box, so it is the embedded default (5433,
 * `database/embedded` `resolvePgPort`), which names the socket file
 * `inspect-sql` looks for.
 */
const RELEASE_POSTGRES: ReleasePostgres = {
  superuser: LEGACY_IDS.pgUser,
  port: 5433,
};

/** Shell single-quote one value for safe interpolation into the script. */
export function sq(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

/**
 * The restart gate: fire iff the RUNNING process predates its configuration.
 *
 * A state comparison rather than a memory of what this run did, which is what
 * makes it both a no-op on an unchanged host and a repair on a drifted one — a
 * converge that wrote a new `env` and then died before restarting leaves an
 * install serving the old address, and a "did I change something just now" flag
 * would never fix it. Ship restarts the unit itself, so the process is newer
 * than both files and a converge after a ship correctly does nothing.
 *
 * Reads `$ENV_FILE`, `$UNIT_PATH` and `$UNIT`, plus — when set and present —
 * `$CRED_DIR` and `$DROPIN_DIR`: the deploy secrets' credential files and their
 * drop-in. Those two are DIRECTORIES on purpose: a dir's mtime moves whenever an
 * entry is added, replaced (`mv`) or removed, so a credential rotated, added or
 * dropped is "configuration newer than the process" with no file to stat.
 * Exported as its own constant so `converge-script.test.ts` can run the exact
 * text that ships against stubbed `systemctl` / `stat` / `/proc/stat` and
 * assert the whole decision table.
 */
export const RESTART_GATE_SH = `newest_config=0
for f in "$ENV_FILE" "$UNIT_PATH"; do
  # Written as an \`if\` rather than \`[ … ] && x=$m\`, whose non-zero status on
  # the false branch would trip \`set -e\`.
  m="$(stat -c %Y "$f")"
  if [ "$m" -gt "$newest_config" ]; then newest_config="$m"; fi
done
for f in "\${CRED_DIR:-}" "\${DROPIN_DIR:-}"; do
  if [ -z "$f" ] || [ ! -e "$f" ]; then continue; fi
  m="$(stat -c %Y "$f")"
  if [ "$m" -gt "$newest_config" ]; then newest_config="$m"; fi
done
if ! systemctl is-active --quiet "$UNIT"; then
  echo "[=] $UNIT is enabled but not running — nothing shipped yet"
else
  # Wall-clock start time as (kernel boot time + the unit's monotonic start),
  # deliberately NOT \`date -d ExecMainStartTimestamp\`: that string carries
  # locale-dependent weekday and month names, which would make this gate depend
  # on the environment systemctl happens to run in. PROC_STAT is /proc/stat
  # everywhere except in the test that exercises this block.
  mono="$(systemctl show -p ExecMainStartTimestampMonotonic --value "$UNIT")"
  btime="$(awk '/^btime /{print $2}' "\${PROC_STAT:-/proc/stat}")"
  if [ -z "$mono" ] || [ "$mono" = "0" ]; then
    started=0   # cannot prove the running process is current → restart it
  else
    started=$(( btime + mono / 1000000 ))
  fi
  # Strictly greater: a config written in the SAME second as the restart is
  # treated as current, because that is overwhelmingly this script's own write
  # followed by its own restart. The alternative (>=) would restart on every
  # single run for any install whose two landed in one second.
  if [ "$newest_config" -gt "$started" ]; then
    systemctl restart "$UNIT"
    echo "[~] restarted $UNIT — its configuration is newer than the running process"
  else
    echo "[=] $UNIT is current with $ENV_FILE and $UNIT_PATH"
  fi
fi`;

/**
 * The approved deploy secrets, read from the script's **stdin**.
 *
 * Converge is handed the approved `KEY=value` lines over the SSH session's
 * stdin (`runScript`'s `stdin`), never in argv and never in the uploaded
 * script — so a value is in no process list, no file under `/tmp`, and no
 * transcript. `render_secret_env` reads those lines, checks that the keys are
 * EXACTLY `$SECRET_KEYS` and `$BOX_SECRET_KEYS` (the app's credentials and
 * the ones converge reads itself; both are the keys the script was generated for — not
 * secret, so they ride in the script), each once, and prints them back for
 * {@link SECRET_CREDENTIALS_SH}. Every diagnostic it writes names the key alone.
 *
 * It runs once, at the top of the script and before anything else can read
 * stdin (`apt-get` would), captured into `SECRET_ENV_LINES`; a refusal
 * fails that assignment, so `set -e` stops the script before the first host
 * mutation. `printf` and `read` are builtins, so the value never becomes an
 * argv here either.
 *
 * Exported as its own constant so `converge-script.test.ts` runs the exact
 * text that ships.
 */
export const SECRET_ENV_SH = `render_secret_env() {
  _seen=" "
  while IFS= read -r _line || [ -n "$_line" ]; do
    [ -z "$_line" ] && continue
    _k="\${_line%%=*}"
    # No refusal quotes the line: a malformed one could be all value.
    case "$_k" in
      ""|*[!A-Z0-9_]*) echo "converge: refusing a malformed secret line on stdin" >&2; return 1 ;;
    esac
    case " $SECRET_KEYS \${BOX_SECRET_KEYS:-} " in
      *" $_k "*) ;;
      *) echo "converge: refusing a secret line on stdin that is not one of: $SECRET_KEYS \${BOX_SECRET_KEYS:-}" >&2; return 1 ;;
    esac
    case "$_seen" in
      *" $_k "*) echo "converge: secret $_k was delivered twice" >&2; return 1 ;;
    esac
    _seen="$_seen$_k "
    printf '%s\\n' "$_line"
  done
  for _k in $SECRET_KEYS \${BOX_SECRET_KEYS:-}; do
    case "$_seen" in
      *" $_k "*) ;;
      *) echo "converge: secret $_k was not delivered" >&2; return 1 ;;
    esac
  done
}`;

/**
 * The deploy secrets as encrypted systemd credentials — never environment
 * variables. An env var is inherited by every process the app starts, readable
 * in `/proc/<pid>/environ` and printed by any environment dump; it also has to
 * survive the runtime tree's declared-environment filters (launcher → gateway →
 * backend), which is exactly where `RESEND_API_KEY` was silently dropped.
 *
 * Each approved secret becomes `$CRED_DIR/<KEY>.cred`, encrypted by
 * `systemd-creds` with the host key (`/var/lib/systemd/credential.secret`,
 * root-only) and bound to its name, so a file renamed to another key fails to
 * decrypt. The instance drop-in `$DROPIN` names each one in a
 * `LoadCredentialEncrypted=` line: on every start systemd decrypts them into the
 * service's private, in-memory credentials directory (`$CREDENTIALS_DIRECTORY`,
 * readable only by the run user, gone when the service stops), and the backend
 * opens `<dir>/<KEY>` (`readDeploySecret`). Host key, not TPM: a Hetzner VM has
 * none, and a TPM-bound credential stops decrypting after a firmware change —
 * a site that will not start.
 *
 * Idempotence differs from {@link PUT_HELPER_SH} for one reason: encryption is
 * randomized, so the same value never produces the same bytes. An existing
 * credential is therefore DECRYPTED and compared with the approved value, and
 * left untouched (mtime and all, so the restart gate stays quiet) when equal.
 * The value moves only through builtins (`printf`, `[`), a pipe and a command
 * substitution — never an argv, never a temp file.
 *
 * Reads `$SECRET_KEYS`, `$SECRET_ENV_LINES`, `$CRED_DIR`, `$DROPIN`,
 * `$DROPIN_DIR` and `put`; `$SYSTEMD_CREDS` overrides the binary in a test.
 * Exported as its own constant so the test runs the exact text that ships.
 */
export const SECRET_CREDENTIALS_SH = `creds="\${SYSTEMD_CREDS:-systemd-creds}"
# The value of key $1 out of $SECRET_ENV_LINES, by parameter expansion alone.
secret_value() {
  _rest="$SECRET_ENV_LINES"
  while [ -n "$_rest" ]; do
    _line="\${_rest%%$'\\n'*}"
    if [ "$_line" = "$_rest" ]; then _rest=""; else _rest="\${_rest#*$'\\n'}"; fi
    case "$_line" in "$1="*) printf '%s' "\${_line#*=}"; return 0 ;; esac
  done
  echo "converge: secret $1 is missing from the delivered lines" >&2
  return 1
}
if [ -n "$SECRET_KEYS" ]; then
  if ! command -v "$creds" >/dev/null 2>&1; then
    echo "converge: $creds is missing — deploy secrets are delivered as encrypted systemd credentials (systemd 250+)" >&2
    exit 1
  fi
  install -d -m 700 "$CRED_DIR"
  for _k in $SECRET_KEYS; do
    _v="$(secret_value "$_k")"
    _f="$CRED_DIR/$_k.cred"
    if [ -f "$_f" ] && [ "$("$creds" decrypt --name="$_k" "$_f" - 2>/dev/null || true)" = "$_v" ]; then
      echo "[=] credential $_k"
    else
      ( umask 077; printf '%s' "$_v" | "$creds" encrypt --with-key=host --name="$_k" - "$_f.new" )
      chmod 600 "$_f.new"
      # Not \`put\`: encryption is randomized, so equality was decided above.
      mv -f "$_f.new" "$_f"
      echo "[~] encrypted credential $_k"
    fi
  done
fi
# A credential no longer required is removed — never left to be loaded.
if [ -d "$CRED_DIR" ]; then
  for _f in "$CRED_DIR"/*.cred; do
    [ -e "$_f" ] || continue
    _k="$(basename "$_f" .cred)"
    case " $SECRET_KEYS " in
      *" $_k "*) ;;
      *) rm -f "$_f"; echo "[-] removed credential $_k (no longer required)" ;;
    esac
  done
fi
# The drop-in naming them. Its dir is kept even when empty: the restart gate
# reads that dir's mtime, which a removed drop-in must still move.
install -d -m 755 "$DROPIN_DIR"
if [ -n "$SECRET_KEYS" ]; then
  {
    echo "# GENERATED by \\\`./equin deploy converge\\\` — do not edit."
    echo "[Service]"
    for _k in $SECRET_KEYS; do echo "LoadCredentialEncrypted=$_k:$CRED_DIR/$_k.cred"; done
  } > "$(staged "$DROPIN")"
  if put "$DROPIN" 644 -; then
    systemctl daemon-reload
    echo "[~] wrote $DROPIN (daemon-reload)"
  else
    echo "[=] $DROPIN"
  fi
elif [ -e "$DROPIN" ]; then
  rm -f "$DROPIN"
  systemctl daemon-reload
  echo "[-] removed $DROPIN (no deploy secrets)"
fi`;

/**
 * The release unit's stop bound: the launcher's ordered teardown (gateway wait
 * 10 s + Postgres fast shutdown 15 s, `launcher/server` boot.ts) with margin.
 */
export const RELEASE_STOP_TIMEOUT_S = 45;

/**
 * The systemd unit — ONE template file for every composition, so nothing
 * per-instance may appear in it. Its paths are `deriveInstall("%i")`, the same
 * function that derives the real instance's paths.
 *
 * `EQUIN_RELEASE_DIR` is explicit because `PrivateTmp=yes` gives the service its
 * own `/tmp`: without it the self-extractor falls back to `tmpdir()` and
 * re-extracts the whole bundle on every boot.
 *
 * `KillMode=mixed`: a stop signals the MAIN process only (the self-extractor,
 * which forwards it to the launcher), so the stop runs in order — the gateway
 * drains its requests and stops the backend while Postgres still serves it,
 * then the launcher stops PgBouncer and fast-shuts Postgres down. systemd's
 * default (`control-group`) signalled every process at once: the backend's
 * Postgres sessions died before it heard its own SIGTERM, so in-flight writes
 * failed and its live-state handoff could not be written (measured on the
 * website box, 2026-11-13). Whatever is left when the main process exits is
 * SIGKILLed, which is why the launcher waits Postgres out.
 *
 * `OOMPolicy=continue`: one process of the unit OOM-killed dies alone.
 * systemd's default (`stop`) stops the whole unit on any OOM kill in its
 * cgroup — the site down until `Restart=always` brings every part back, for
 * one backend worker that ran out of memory (the gateway relaunches a backend
 * that died; the dev host's login-service unit carries the same line, for the
 * same reason — `systemd-unit.ts`).
 *
 * `TimeoutStopSec` covers that ordered stop: the launcher's gateway wait (10 s,
 * inside which the gateway's own budget runs) plus Postgres's fast shutdown
 * (15 s, then immediate) — {@link RELEASE_STOP_TIMEOUT_S}.
 */
export function unitTemplate(): string {
  const t = deriveInstall(SYSTEMD_INSTANCE);
  return `[Unit]
Description=equin composition ${SYSTEMD_INSTANCE}
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${t.runUser}
ExecStart=${currentAppPath(SYSTEMD_INSTANCE)}
EnvironmentFile=${t.envFile}
Environment=${envName("DIR")}=${t.dataDir}
Environment=${envName("RELEASE_DIR")}=${t.runtimeDir}
Restart=always
RestartSec=2
KillMode=mixed
OOMPolicy=continue
TimeoutStopSec=${RELEASE_STOP_TIMEOUT_S}
PrivateTmp=yes

[Install]
WantedBy=multi-user.target
`;
}

/**
 * How long Caddy holds a visitor's request while nothing listens on the
 * install's loopback port, before answering 502.
 *
 * The install is ONE systemd unit (launcher → gateway → Postgres → backend).
 * A ship normally swaps only the backend, through the running gateway, and the
 * port never closes. But every restart of the unit — a ship whose release
 * changes the host, converge's restart gate, a crash's `Restart=always` —
 * leaves the loopback port closed from the moment the old gateway stops
 * listening (the start of its shutdown) until the new one binds (once Postgres
 * is up): ~2 s on a warm, pre-extracted box.
 * Without a hold Caddy answered every request in that window with an empty
 * 502, which visitors' pages report as a crash (report-1794450182-hykohj: each
 * occurrence inside a deploy's restart).
 *
 * Only a refused DIAL is held for any method — the request never reached the
 * install, so sending it once the port answers is sending it for the first
 * time. A request cut mid-flight by the stopping process is re-sent only for
 * GET (Caddy's default `retry_match`), never a write.
 *
 * The bound is the restart, not a guess at a slow handler: the old gateway's
 * whole ordered stop ({@link RELEASE_STOP_TIMEOUT_S} at most) plus a cold
 * start that extracts the bundle and starts Postgres. Past it the install is down, not restarting, and the 502 is
 * the true answer.
 */
export const EDGE_RESTART_HOLD_SEC = 60;

/**
 * How long a WebSocket a visitor opened under the previous Caddy config keeps
 * running after a reload (`stream_close_delay`). Caddy's default is 0: every
 * reload — a converge whose site block changed — closes every upgraded
 * connection at once (equin.ai, 2026-11-19 04:51:39 and 04:52:17 UTC: two
 * reloads, ~48 live sockets cut each time, every tab reconnecting and
 * replaying its subs in the same second). The upstream is the install's own
 * loopback gateway, the same under either config, so an old stream is still
 * served correctly; the bound only stops a stream from pinning the old config
 * forever. A gateway or unit restart still ends its sockets — that is the
 * backend going away, not the edge.
 */
export const EDGE_STREAM_CLOSE_DELAY_HOURS = 6;

/**
 * The gateway's reserved control-API prefix (`gateway/proxy.go`: every
 * `/gateway/…` path is the gateway's own, on every host). Never served
 * publicly — see {@link caddySite}.
 */
export const GATEWAY_API_PREFIX = "/gateway/";

/**
 * The edge access log's bounds: Caddy rotates the file past
 * {@link EDGE_ACCESS_LOG_ROLL_MB} (gzipping each roll, ~10x smaller), keeps
 * {@link EDGE_ACCESS_LOG_ROLLS} of them and none older than
 * {@link EDGE_ACCESS_LOG_KEEP_DAYS} — so the log costs at most ~400 MB of the
 * box's disk whatever the traffic. One demo boot is ~700 module requests at
 * ~350 B a line (headers dropped), so a roll holds ~400 demo boots and the
 * whole log days of the busiest site traffic seen (2026-11-19).
 */
export const EDGE_ACCESS_LOG_ROLL_MB = 100;
export const EDGE_ACCESS_LOG_ROLLS = 30;
export const EDGE_ACCESS_LOG_KEEP_DAYS = 14;

/**
 * How much of a visitor's address the access log keeps: the /24 (IPv4) or /48
 * (IPv6) network, never the whole address — enough to follow one visitor's
 * requests by time and network, not to identify them. The user's choice
 * (2026-11-25, decision D6), matching the analytics, which keep the country.
 * Both the TCP peer (`remote_ip`) and the visitor Caddy reads from the trusted
 * forwarding header (`client_ip`) are masked.
 *
 * The file is 0640 (`mode`): the edge's log dir carries a default ACL giving
 * the agents' read-only account read access (apps/deploy/box-access), and a
 * file created 0600 would mask that entry out of every roll.
 */
export const EDGE_ACCESS_LOG_IPV4_MASK = 24;
export const EDGE_ACCESS_LOG_IPV6_MASK = 48;

/**
 * How long a browser remembers to reach the site over HTTPS only (HSTS
 * `max-age`, one year — the usual value). Without it, a visitor typing the bare
 * host goes to `http://` first and pays a round trip for Caddy's redirect on
 * every new visit; with it, the browser goes straight to `https://` from the
 * second visit on. No `includeSubDomains` (a deployment names its own hosts,
 * not every subdomain of its zone) and no `preload` (an opt-in list that is
 * slow to leave).
 */
export const HSTS_MAX_AGE_SEC = 365 * 24 * 60 * 60;

/**
 * How long Cloudflare's edge keeps a page's HTML (and every other response the
 * origin marks `no-cache`: the unhashed root files) before asking the origin
 * again, behind a `cloudflare` edge. Every ship purges it
 * ({@link edgeDocumentCacheTag}), so this bounds only what changes WITHOUT a
 * ship — the head the running backend renders (the theme's CSS) — and a purge
 * that failed loudly. Before it, every page view crossed to the origin
 * (Germany): Europe's first byte went 116 → ~200 ms, the rest of the world's
 * share over 1.5 s from ~3% to ~16% (2026-11-23/24).
 */
export const EDGE_DOCUMENT_MAX_AGE_SEC = 10 * 60;

/**
 * How long past {@link EDGE_DOCUMENT_MAX_AGE_SEC} the edge may still answer
 * with its copy while it refetches in the background, so a quiet edge (most of
 * the world sees a few loads a day) answers from cache rather than from
 * Germany. Short of a day on purpose: a copy older than every address the
 * origin keeps (web-artifacts' `served-addresses`, a day) could name modules
 * that are gone.
 */
export const EDGE_DOCUMENT_STALE_SEC = 60 * 60;

/**
 * How long past {@link EDGE_DOCUMENT_MAX_AGE_SEC} the edge may still answer
 * with its copy while the origin is down (`stale-if-error`): a reboot or a
 * Caddy restart, about a minute, about twice a month. Cloudflare answers from
 * its copy, `CF-Cache-Status: STALE`, when the origin "returns a 5xx error or
 * cannot be reached" — so 521 / 522 as well as a 502 — and without the
 * directive does so "for as long as the content stays in cache"
 * (developers.cloudflare.com/cache/guides/invalidate-cache, "Stale content
 * during revalidation"). The directive is the bound, not the switch: a copy
 * served while the origin is down stays short of the day an address is kept
 * (web-artifacts' `served-addresses`), as for
 * {@link EDGE_DOCUMENT_STALE_SEC}. It cannot help an edge holding no copy
 * (purged by a ship, evicted, never asked), and Cloudflare ignores it while
 * the zone's Always Online is on.
 */
export const EDGE_DOCUMENT_ERROR_STALE_SEC = 12 * 60 * 60;

/**
 * The `Cache-Tag` every edge-cached document of one deployment carries, and
 * the tag converge and ship purge after their scripts — one spelling for
 * both, so the cache and its purge cannot drift apart. Per composition, so
 * purging one composition never drops another's pages from the same zone (two
 * deployments of ONE composition in a zone share it, and purge each other —
 * more than needed, never less).
 */
export function edgeDocumentCacheTag(compositionId: string): string {
  return `equin-documents-${compositionId}`;
}

/**
 * The request paths whose answers are never edge-cached as documents: the
 * API and its sockets are live (and the API's own headers say so), the
 * gateway's control API is refused above, and the gateway's public hold
 * routes (the held page's wait, an open tab's hold watch, the held page on
 * its own path — `gateway/held_page.go`) answer per request.
 */
export const EDGE_LIVE_PATHS = [
  "/api/*",
  "/ws/*",
  GATEWAY_API_PREFIX + "*",
  HOLD_ROUTE_PREFIX + "*",
] as const;

/**
 * The site block's edge cache for documents, `cloudflare` edge only (empty
 * for `direct`: no CDN, nothing to purge). It adds
 * `Cloudflare-CDN-Cache-Control` — read by Cloudflare alone, never forwarded
 * to the browser — and the deployment's `Cache-Tag` (also stripped by
 * Cloudflare) to the answers the origin marks `no-cache`: content that
 * changes only with a release (the HTML shell, the unhashed root files).
 * The browser sees the origin's `no-cache` and revalidates with the edge
 * only because the zone's Cache Rule says Browser TTL "respect origin"
 * (`edge-rule.ts`): without it Cloudflare replaces that `no-cache` with the
 * zone's Browser Cache TTL (`max-age=14400` on equin.ai, 2026-12-08).
 * Only 200 and its revalidation 304, so an error page is never kept; never on
 * {@link EDGE_LIVE_PATHS}. While the origin is down the edge answers with its
 * last good copy ({@link EDGE_DOCUMENT_ERROR_STALE_SEC}): the page loads, its
 * boot snapshot (`/api/*`, never kept) does not, and the boot screen says the
 * data could not load, with Retry; an open tab's sockets reconnect once the
 * origin is back.
 *
 * Those answers vary by nothing the edge's cache key leaves out. Cloudflare
 * keys by URL (host, path, query) and never by a request header (custom
 * header keys are Enterprise only), so an answer cached here is safe only
 * when the gateway answers ONE thing per URL: the same bytes for a path (the
 * shell, the theme's head, the page's snapshot — keyed by path and build), no
 * cookie set or read, and no request header choosing another answer. What
 * must vary per request has a path of its own under {@link EDGE_LIVE_PATHS}
 * — the gateway's hold watch and the held page's wait live at
 * `/_gateway/hold/*` (`gateway/held_page.go`) for this reason: on `/`,
 * told apart by a header, the edge answered them with the cached shell.
 * (Conditional and encoding headers are the edge's own: it revalidates and
 * negotiates them itself.)
 *
 * A hold (`gateway/held_page.go`) does not stop the edge answering a page
 * load with its copy of the shell: the held page is a 503 `no-store`, never
 * kept, and Cloudflare answers from its copy without asking the origin —
 * while fresh ({@link EDGE_DOCUMENT_MAX_AGE_SEC}), and while stale
 * ({@link EDGE_DOCUMENT_STALE_SEC}, then {@link EDGE_DOCUMENT_ERROR_STALE_SEC}),
 * since the refetch only meets the 503.
 * Purging at a hold would need the zone's token on the box. So the shell
 * itself hands over: its boot snapshot answers 503 marked held, and the boot
 * sends the tab to the held page on its own path (`/_gateway/hold/page`,
 * network/live/boot-snapshot), which reloads into the address once the hold
 * ends.
 *
 * Gated on the edge, like the purge in ship: a site block that caches HTML
 * at the edge exists only where ship purges it.
 */
function edgeDocumentCacheLines(
  edge: DeploymentEdge,
  compositionId: string,
): string {
  if (edge === "direct") return "";
  return `\t@edge_documents not path ${EDGE_LIVE_PATHS.join(" ")}
\theader @edge_documents {
\t\tCloudflare-CDN-Cache-Control "max-age=${EDGE_DOCUMENT_MAX_AGE_SEC}, stale-while-revalidate=${EDGE_DOCUMENT_STALE_SEC}, stale-if-error=${EDGE_DOCUMENT_ERROR_STALE_SEC}"
\t\tCache-Tag "${edgeDocumentCacheTag(compositionId)}"
\t\tmatch {
\t\t\tstatus 200 304
\t\t\theader Cache-Control no-cache
\t\t}
\t}
`;
}

/**
 * Where Cloudflare publishes the address ranges its proxies connect from. Read
 * ON THE BOX at every converge of a `cloudflare` edge (`CLOUDFLARE_RANGES_SH`),
 * so the trust list and the firewall follow Cloudflare rather than a copy in
 * this repo that ages silently.
 */
export const CLOUDFLARE_RANGE_URLS = [
  "https://www.cloudflare.com/ips-v4",
  "https://www.cloudflare.com/ips-v6",
] as const;

/**
 * Fewer ranges than this is not a list Cloudflare published (it publishes ~22),
 * it is a truncated or tampered answer — and firewalling the site to it would
 * shut out most of Cloudflare, so most visitors.
 */
export const CLOUDFLARE_MIN_RANGES = 10;

/**
 * `CF_RANGES` — Cloudflare's published ranges, space-separated, or the script
 * stops. Every token must be a CIDR (it is interpolated into the Caddyfile and
 * into ufw's argv), and there must be at least {@link CLOUDFLARE_MIN_RANGES}.
 * A failed fetch is fatal rather than "keep the last list": converge cannot
 * tell a stale list from a correct one, and a loud stop is what a human can act on.
 */
export const CLOUDFLARE_RANGES_SH = `CF_RANGES=""
for url in ${CLOUDFLARE_RANGE_URLS.map((u) => sq(u)).join(" ")}; do
  if ! body="$(curl -fsS --max-time 20 "$url")"; then
    echo "could not read Cloudflare's address ranges from $url — this deployment's edge is cloudflare, so Caddy's trust list and the firewall need them" >&2
    exit 1
  fi
  for r in $body; do
    if ! printf '%s' "$r" | grep -Eq '^[0-9a-fA-F:.]+/[0-9]{1,3}$'; then
      echo "Cloudflare's range list from $url holds a token that is not a CIDR: $r" >&2
      exit 1
    fi
    CF_RANGES="$CF_RANGES $r"
  done
done
CF_RANGES="\${CF_RANGES# }"
cf_count=$(printf '%s\\n' $CF_RANGES | grep -c .)
if [ "$cf_count" -lt ${CLOUDFLARE_MIN_RANGES} ]; then
  echo "Cloudflare published only $cf_count address ranges (expected at least ${CLOUDFLARE_MIN_RANGES}) — refusing to firewall the site to them" >&2
  exit 1
fi
echo "[=] Cloudflare publishes $cf_count address ranges"
`;

/**
 * The root Caddyfile's global options for an edge: shell that prints them,
 * reading `$CF_RANGES`. Empty for `direct`, so that root file stays the bare
 * import it always was.
 *
 * For `cloudflare`, Caddy trusts ONLY Cloudflare's ranges, and from them takes
 * the client's address from `CF-Connecting-IP` — which makes `{client_ip}` (the
 * site block's forwarded header, the access log's client) the visitor rather
 * than the Cloudflare server that connected. A global option is server-wide by
 * nature, which is why converge refuses a box whose sites disagree on edge.
 */
export function caddyGlobalOptionsSh(edge: DeploymentEdge): string {
  if (edge === "direct") return "";
  return `printf '{\\n\\tservers {\\n\\t\\ttrusted_proxies static %s\\n\\t\\tclient_ip_headers CF-Connecting-IP\\n\\t}\\n}\\n' "$CF_RANGES"; `;
}

/**
 * Step 7 for a `direct` edge: the world may reach SSH, 80/443 (TCP) and 443
 * (UDP, HTTP/3). Also the repair back from `cloudflare`: a rule admitting only
 * one source range is not one of ours here, so finding any resets the set.
 */
const DIRECT_FIREWALL_SH = `ufw_status="$(ufw status verbose 2>/dev/null || true)"
if printf '%s' "$ufw_status" | grep -qF 'Status: active' \\
  && printf '%s' "$ufw_status" | grep -qF 'Default: deny (incoming), allow (outgoing)' \\
  && printf '%s' "$ufw_status" | grep -qF "$FIREWALL_RULE" \\
  && printf '%s' "$ufw_status" | grep -qF "$QUIC_RULE" \\
  && ! printf '%s' "$ufw_status" | grep -Eq '^80,443/tcp'; then
  echo "[=] ufw: deny incoming, allow $FIREWALL_RULE $QUIC_RULE"
else
  # A reset drops rules a previous edge left (Cloudflare's ranges). ufw is
  # disabled until the enable below, so the SSH session converge runs over is
  # never cut.
  ufw --force reset >/dev/null
  ufw default deny incoming >/dev/null
  ufw default allow outgoing >/dev/null
  ufw allow "$FIREWALL_RULE" >/dev/null
  ufw allow "$QUIC_RULE" >/dev/null
  ufw --force enable >/dev/null
  echo "[~] ufw: deny incoming, allow $FIREWALL_RULE $QUIC_RULE"
fi
`;

/**
 * Step 7 for a `cloudflare` edge: the world may reach SSH only; 80 and 443
 * (TCP) are admitted from Cloudflare's published ranges and nothing else, so
 * neither the CDN nor the `CF-Connecting-IP` Caddy trusts can be bypassed.
 * Port 80 stays open to Cloudflare because Caddy renews its certificate by
 * HTTP-01 through it. No UDP 443: Cloudflare reaches the origin over TCP.
 *
 * Already applied iff ufw is active, denies by default, admits SSH, and its
 * `80,443/tcp` rules are exactly one per published range — so a range
 * Cloudflare dropped, one it added, or the world-open rule of a `direct` past
 * all read as drift, and the set is rebuilt from a reset (ufw is disabled until
 * the enable, so the SSH session converge runs over survives it).
 */
const CLOUDFLARE_FIREWALL_SH = `ufw_status="$(ufw status 2>/dev/null || true)"
ufw_verbose="$(ufw status verbose 2>/dev/null || true)"
cf_rules_ok=1
for r in $CF_RANGES; do
  printf '%s\\n' "$ufw_status" | grep -E '^80,443/tcp' | grep -qF " $r" || cf_rules_ok=0
done
web_rules=$(printf '%s\\n' "$ufw_status" | grep -Ec '^80,443/tcp' || true)
if printf '%s' "$ufw_verbose" | grep -qF 'Status: active' \\
  && printf '%s' "$ufw_verbose" | grep -qF 'Default: deny (incoming), allow (outgoing)' \\
  && printf '%s\\n' "$ufw_status" | grep -Eq "^$SSH_RULE[[:space:]]" \\
  && ! printf '%s' "$ufw_status" | grep -qF "$FIREWALL_RULE" \\
  && ! printf '%s' "$ufw_status" | grep -qF "$QUIC_RULE" \\
  && [ "$cf_rules_ok" -eq 1 ] && [ "$web_rules" -eq "$cf_count" ]; then
  echo "[=] ufw: deny incoming, allow $SSH_RULE, 80,443/tcp from Cloudflare only ($cf_count ranges)"
else
  ufw --force reset >/dev/null
  ufw default deny incoming >/dev/null
  ufw default allow outgoing >/dev/null
  ufw allow "$SSH_RULE" >/dev/null
  for r in $CF_RANGES; do
    ufw allow proto tcp from "$r" to any port 80,443 >/dev/null
  done
  ufw --force enable >/dev/null
  echo "[~] ufw: deny incoming, allow $SSH_RULE, 80,443/tcp from Cloudflare only ($cf_count ranges)"
fi
`;

/**
 * TEMPORARY MEASUREMENT — whether the packets conntrack marks invalid (which
 * ufw's `before.rules` drops, unlogged at `LOGLEVEL=low`) come from
 * Cloudflare's ranges, and so could be what fails a visitor's request with a
 * 520/522/525 now and then (report-1795457134-or3rra, task-1796411811).
 * `true` installs the watch on a `cloudflare` edge; `false` makes the next
 * converge remove it from the box. Flip it to `false` once the question is
 * answered, converge, then delete this constant and both scripts.
 */
export const INVALID_WATCH = true;

/** The nftables table the watch lives in — its own, so ufw never touches it. */
export const INVALID_WATCH_TABLE = "inet equin_invalid_watch";
const INVALID_WATCH_FILE = "/etc/equin/invalid-watch.nft";

/**
 * Step 9 while {@link INVALID_WATCH} is on (cloudflare edge only): an
 * nftables table of its own that COUNTS and LOGS invalid packets and drops
 * nothing — every chain's policy is accept, and it runs just before ufw's
 * `filter` hook (priority -1), which still drops them as it always did. Named
 * counters split them: `invalid_all`, `invalid_cloudflare`,
 * `invalid_cloudflare_web` (to 80/443) and `invalid_other`; each packet is
 * logged to the kernel log with its TCP sequence and options, prefix
 * `equin-invalid cf: ` (≤ 30/min) or `equin-invalid other: ` (≤ 6/min).
 * Reading it: `nft list counters table inet equin_invalid_watch`,
 * `journalctl -k --grep equin-invalid`.
 *
 * Reads `$CF_RANGES`. The ruleset lands through `put`, and is loaded only
 * when it changed or the table is missing (a reload zeroes the counters), as
 * one atomic `nft -f` that replaces the table. Runs after the restart gate, so
 * a failure here fails the run without leaving any other step undone.
 */
export const INVALID_WATCH_SH = `cf4=""
cf6=""
for r in $CF_RANGES; do
  case "$r" in
    *:*) cf6="$cf6\${cf6:+, }$r" ;;
    *) cf4="$cf4\${cf4:+, }$r" ;;
  esac
done
cf4_elements=""
[ -z "$cf4" ] || cf4_elements="elements = { $cf4 }"
cf6_elements=""
[ -z "$cf6" ] || cf6_elements="elements = { $cf6 }"
if ! command -v nft >/dev/null 2>&1; then
  echo "[+] installing: nftables (the invalid-packet watch)"
  apt-get update -qq
  apt-get install -y --no-install-recommends nftables
fi
mkdir -p ${dirname(INVALID_WATCH_FILE)}
cat > "$(staged ${INVALID_WATCH_FILE})" <<NFT_EOF
# GENERATED by \\\`./equin deploy converge\\\` — a temporary measurement; it drops nothing.
table ${INVALID_WATCH_TABLE}
delete table ${INVALID_WATCH_TABLE}
table ${INVALID_WATCH_TABLE} {
	set cloudflare4 { type ipv4_addr; flags interval; auto-merge; $cf4_elements }
	set cloudflare6 { type ipv6_addr; flags interval; auto-merge; $cf6_elements }
	counter invalid_all {}
	counter invalid_cloudflare {}
	counter invalid_cloudflare_web {}
	counter invalid_other {}
	chain input {
		type filter hook input priority -1; policy accept;
		ct state invalid jump invalid
	}
	chain invalid {
		counter name invalid_all
		ip saddr @cloudflare4 goto cloudflare
		ip6 saddr @cloudflare6 goto cloudflare
		counter name invalid_other
		limit rate 6/minute burst 12 packets log prefix "equin-invalid other: " flags tcp sequence,options
	}
	chain cloudflare {
		counter name invalid_cloudflare
		tcp dport { 80, 443 } counter name invalid_cloudflare_web
		limit rate 30/minute burst 60 packets log prefix "equin-invalid cf: " flags tcp sequence,options
	}
}
NFT_EOF
if put ${INVALID_WATCH_FILE} 644 - || ! nft list table ${INVALID_WATCH_TABLE} >/dev/null 2>&1; then
  nft -f ${INVALID_WATCH_FILE}
  echo "[~] invalid-packet watch: ${INVALID_WATCH_TABLE} loaded (counters start at 0)"
else
  echo "[=] invalid-packet watch: ${INVALID_WATCH_TABLE}"
fi
`;

/** Step 9 otherwise: the watch is removed from a box that still has it. */
export const INVALID_WATCH_REMOVE_SH = `if command -v nft >/dev/null 2>&1 && nft list table ${INVALID_WATCH_TABLE} >/dev/null 2>&1; then
  nft delete table ${INVALID_WATCH_TABLE}
  echo "[-] invalid-packet watch: removed ${INVALID_WATCH_TABLE}"
fi
if [ -e ${INVALID_WATCH_FILE} ]; then
  rm -f ${INVALID_WATCH_FILE}
  echo "[-] removed ${INVALID_WATCH_FILE}"
fi
`;

/** How long converge's `apt-get` waits for another apt or dpkg run to let go of the dpkg lock. */
export const APT_LOCK_TIMEOUT_SEC = 600;

/**
 * Every `apt-get` converge runs, as a function of that name: bash looks up a
 * function before a command, so no `apt-get` written in the script (or in a
 * step pasted into it) can skip it. Defined before the first step.
 *
 * The box runs apt itself: apt-daily.service (`apt-get update`, then a
 * download-only unattended-upgrades) and apt-daily-upgrade.service (the
 * install, which holds the dpkg lock for minutes). Two waits cover both:
 * - The dpkg lock: `DPkg::Lock::Timeout`, as `install.sh` does. apt waits for
 *   it instead of failing.
 * - The package-lists lock, which `apt-get update` takes with no timeout at
 *   all (apt 2.x `pkgAcquire::GetLock`): a transient unit ordered after both
 *   services. systemd starts it only once a start job of either that is under
 *   way has finished, so the wait is pushed by systemd, not polled. When
 *   neither runs, it returns at once.
 * Compensates for: apt's lists lock has no timeout option.
 */
export const APT_GET_SH = `apt-get() {
  systemd-run --quiet --wait --collect --property=After=apt-daily.service --property=After=apt-daily-upgrade.service true
  command apt-get -o DPkg::Lock::Timeout=${APT_LOCK_TIMEOUT_SEC} "$@"
}`;

/** The apt config converge owns: sorted after the distro's 50unattended-upgrades, so its values win. */
export const UPDATE_POLICY_APT_CONF = "/etc/apt/apt.conf.d/52equin-updates";

/**
 * Step 3a: the box installs every update, not only security fixes. Out of the
 * box, Ubuntu's unattended-upgrades takes the security origins only, so
 * equin.ai had 74 packages from noble-updates and a Caddy release never
 * installed (2026-12-08). On every box:
 * - unattended-upgrades also takes `<codename>-updates` and Caddy's own
 *   repository (origin `cloudsmith/caddy/stable`, which converge adds in
 *   step 5), on top of the distro's security origins;
 * - it removes kernels no longer needed (its default, stated);
 * - it never reboots: when a box reboots is the reboot policy's to decide,
 *   not unattended-upgrades' (stated, so a hand edit of the distro's file
 *   cannot turn it on at its own hour).
 * Its timers stay the distro's (daily, around 06:00 local). The file lands
 * through `put`.
 */
export const UPDATE_POLICY_SH = `cat > "$(staged ${UPDATE_POLICY_APT_CONF})" <<'APT_POLICY_EOF'
// GENERATED by \`./equin deploy converge\` — do not edit.
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
Unattended-Upgrade::Origins-Pattern {
	"origin=\${distro_id},archive=\${distro_codename}-updates";
	"origin=cloudsmith/caddy/stable";
};
Unattended-Upgrade::Remove-Unused-Kernel-Packages "true";
Unattended-Upgrade::Automatic-Reboot "false";
APT_POLICY_EOF
if put ${UPDATE_POLICY_APT_CONF} 644 -; then
  echo "[~] wrote ${UPDATE_POLICY_APT_CONF} (updates and Caddy included)"
else
  echo "[=] ${UPDATE_POLICY_APT_CONF}"
fi
for t in apt-daily.timer apt-daily-upgrade.timer; do
  if systemctl is-enabled --quiet "$t" && systemctl is-active --quiet "$t"; then
    echo "[=] $t on"
  else
    systemctl enable --now "$t" >/dev/null 2>&1
    echo "[+] $t on"
  fi
done
`;

/**
 * The visitor's address as the ONE `X-Forwarded-For` hop the gateway receives.
 *
 * Behind Cloudflare, Caddy trusts the connecting proxy and so APPENDS it to the
 * header Cloudflare sent (`<visitor>, <cloudflare>`); the gateway then appends
 * Caddy — three hops, and `requestClientIp`'s "second to last" would name
 * Cloudflare. Setting the header to `{client_ip}` (the visitor, read from
 * `CF-Connecting-IP` by the global options) keeps the chain the backend reads at
 * exactly two hops on either edge: `<visitor>, 127.0.0.1`. `direct` needs no
 * line — Caddy's default already replaces an untrusted client's header with
 * its peer, which IS the visitor.
 */
function forwardedForLine(edge: DeploymentEdge): string {
  return edge === "direct" ? "" : "\t\theader_up X-Forwarded-For {client_ip}\n";
}

/** This deployment's Caddy site block: TLS in front, plain HTTP on loopback. */
export function caddySite(
  hostnames: string[],
  loopbackPort: number,
  accessLogPath: string,
  edge: DeploymentEdge,
  compositionId: string,
): string {
  // No `header_up Host`: each install runs its OWN gateway with
  // `-default-namespace <composition>`, and the gateway's `parseWorktree`
  // yields no worktree for anything not ending in `.localhost` — so a public
  // Host falls straight through to the default namespace. Caddy handles ACME,
  // renewal and WebSocket upgrades natively.
  //
  // `encode` and the asset `Cache-Control` belong HERE rather than in the app:
  // the backend serves the web dist uncompressed and unlabelled, so without
  // these every visitor pays ~4x the bytes and every REPEAT visitor re-downloads
  // the whole bundle. Caddy is the only layer that sees the finished response,
  // and it is generated, so a deployment cannot forget them.
  //
  // The `immutable` year is safe for `/assets/*` ONLY: vite content-hashes those
  // filenames, so a changed file is a changed URL. Everything else (the HTML
  // shell, the unhashed root icons) is deliberately left revalidating — caching
  // index.html for a year would pin visitors to a stale build forever. Behind
  // Cloudflare the edge (never the browser) keeps those for minutes, purged on
  // every ship ({@link edgeDocumentCacheLines}).
  //
  // `Strict-Transport-Security` on every response ({@link HSTS_MAX_AGE_SEC}):
  // Caddy serves only HTTPS (it redirects `http://` after answering the ACME
  // challenge), on either edge, so telling browsers to skip the `http://` hop
  // costs nothing. Here, not in Cloudflare's dashboard, for the same reason as
  // the cache policy: one reviewed copy, and the direct edge gets it too.
  //
  // `respond <HOST_ONLY_PREFIX>* 404` refuses the box-only routes (analytics
  // reports, read over SSH from the local deploy app) before they reach the
  // gateway. Caddy's fixed directive order runs `respond` ahead of
  // `reverse_proxy`, so its position in the block is not what makes it win.
  // `hostOnly()` on the backend is the second, independent guard.
  //
  // `stream_close_delay` keeps visitors' WebSockets open across a reload
  // ({@link EDGE_STREAM_CLOSE_DELAY_HOURS}).
  //
  // `respond <GATEWAY_API_PREFIX>* 404` refuses the gateway's own control
  // API (stop / restart / hold a backend, deploy, list the box's services and
  // paths) the same way. The gateway is the first guard: a request that came
  // through this edge is a visitor, never the owner, and `/gateway/*` answers
  // the owner only (`gateway/principal.go`). This is the second, so neither
  // alone stands between the internet and the box's controls.
  //
  // `log` is the edge access log: one JSON line per request (protocol — HTTP/2
  // or HTTP/3 —, status, bytes, duration, client), written by the only layer
  // that sees every request a visitor's browser sent, including the ones the
  // browser cancels. Without it a visitor's failed module download could only
  // be guessed at ("lost on the visitor's side"): the box kept a line only for
  // a response it could not finish. Headers and TLS details are dropped: they
  // are ~75% of a line and say nothing the protocol, client and URI do not
  // (and the visitor's browser is in the site's analytics).
  return `${hostnames.join(", ")} {
\tlog {
\t\toutput file ${accessLogPath} {
\t\t\tmode 0640
\t\t\troll_size ${EDGE_ACCESS_LOG_ROLL_MB}MiB
\t\t\troll_keep ${EDGE_ACCESS_LOG_ROLLS}
\t\t\troll_keep_for ${EDGE_ACCESS_LOG_KEEP_DAYS * 24}h
\t\t}
\t\tformat filter {
\t\t\trequest>headers delete
\t\t\trequest>tls delete
\t\t\tresp_headers delete
\t\t\trequest>remote_ip ip_mask {
\t\t\t\tipv4 ${EDGE_ACCESS_LOG_IPV4_MASK}
\t\t\t\tipv6 ${EDGE_ACCESS_LOG_IPV6_MASK}
\t\t\t}
\t\t\trequest>client_ip ip_mask {
\t\t\t\tipv4 ${EDGE_ACCESS_LOG_IPV4_MASK}
\t\t\t\tipv6 ${EDGE_ACCESS_LOG_IPV6_MASK}
\t\t\t}
\t\t}
\t}
\tencode zstd gzip
\trespond ${HOST_ONLY_PREFIX}* 404
\trespond ${GATEWAY_API_PREFIX}* 404
\theader Strict-Transport-Security "max-age=${HSTS_MAX_AGE_SEC}"
\theader /assets/* Cache-Control "public, max-age=31536000, immutable"
${edgeDocumentCacheLines(edge, compositionId)}\treverse_proxy ${listenAddress(loopbackPort)} {
${forwardedForLine(edge)}\t\tlb_try_duration ${EDGE_RESTART_HOLD_SEC}s
\t\tlb_try_interval 250ms
\t\tstream_close_delay ${EDGE_STREAM_CLOSE_DELAY_HOURS}h
\t}
}
`;
}

/**
 * The options the Deploy app's install command (`deploy/ssh-setup`) gave the
 * deploy key before the link account existed: forwards to any loopback port,
 * for the box link's tunnel. Spelled here as the bytes it wrote, because the
 * step below matches them exactly.
 */
export const LEGACY_DEPLOY_KEY_OPTIONS = `restrict,pty,port-forwarding,permitopen="127.0.0.1:*"`;
/** What that command writes now: no forwarding. */
export const DEPLOY_KEY_OPTIONS = "restrict,pty";

/** A key line we are willing to match and write: no quote, backslash or option. */
const PLAIN_PUBLIC_KEY = /^ssh-[a-z0-9-]+ [A-Za-z0-9+/=]+ [A-Za-z0-9_.@-]+$/;

/**
 * Step 15: retire the forwarding grant on the deploy key. Since the box link
 * and host-only reads log in as the link account (`deploy/box-link/link-key`),
 * the deploy key is used by deploy runs only and needs no forward — a
 * leftover grant would let whoever holds a deploy run's agent reach the
 * gateway's loopback port as the owner without a command at all.
 *
 * The session running this script authenticated with that very line, so the
 * edit must not be able to lock the next deploy out:
 * - only a line that is EXACTLY `LEGACY_DEPLOY_KEY_OPTIONS <the registry's
 *   public key>` is touched, and it becomes exactly
 *   `DEPLOY_KEY_OPTIONS <the same key>` (what the install command writes
 *   now), in place; any other line of the key that still forwards is named
 *   in a `[warn]` line;
 * - every other byte is kept, proven before the file lands (atomically,
 *   through `put`); a proof that fails leaves the file untouched with a
 *   `[warn]` — never a failed deploy over a grant nothing uses;
 * - sshd reads `authorized_keys` at login only, so this session is unaffected.
 */
export function deployKeyForwardingRetireSh(opts: {
  sshUser: string;
  deployPublicKey: string | null;
}): string {
  const key = opts.deployPublicKey?.trim() ?? null;
  if (key === null || !PLAIN_PUBLIC_KEY.test(key)) {
    return `# ── 15. The deploy key's forwarding grant: no plain public key on record, nothing to match.
echo "[=] deploy key line: no plain public key recorded for this server; its options were not checked"
`;
  }
  const blob = key.split(" ")[1]!;
  const oldLine = `${LEGACY_DEPLOY_KEY_OPTIONS} ${key}`;
  const newLine = `${DEPLOY_KEY_OPTIONS} ${key}`;
  // Byte-level throughout (LC_ALL=C, grep -a): in a UTF-8 locale GNU grep
  // hides a line with invalid UTF-8, and a check built on it could not see it
  // go. Neither value holds a backslash (PLAIN_PUBLIC_KEY), so awk -v keeps
  // them as written.
  return `# ── 15. The deploy key's forwarding grant (retired: the link account forwards now).
DEPLOY_HOME="$(getent passwd ${sq(opts.sshUser)} | cut -d: -f6 || true)"
DEPLOY_OLD=${sq(oldLine)}
DEPLOY_NEW=${sq(newLine)}
if [ -z "$DEPLOY_HOME" ]; then
  echo "[warn] deploy key: no home directory for ${opts.sshUser.replace(/[^A-Za-z0-9_.-]/g, "?")}; its authorized_keys line was not checked" >&2
else
  DEPLOY_KEYS="$DEPLOY_HOME/.ssh/authorized_keys"
  if [ -f "$DEPLOY_KEYS" ] && LC_ALL=C grep -aFxq -- "$DEPLOY_OLD" "$DEPLOY_KEYS"; then
    # The line is replaced where it stands (sshd takes the first matching
    # line, so its place is kept), and the result is proven to differ from
    # the file by exactly that: swapped back, it is the file again, byte for
    # byte. Anything else leaves the file untouched and says so — never a
    # failed deploy over a grant nothing uses.
    DEPLOY_STAGED="$(staged "$DEPLOY_KEYS")"
    LC_ALL=C awk -v o="$DEPLOY_OLD" -v n="$DEPLOY_NEW" '$0 == o { print n; next } { print }' "$DEPLOY_KEYS" > "$DEPLOY_STAGED"
    { cat "$DEPLOY_KEYS"; [ -z "$(tail -c1 "$DEPLOY_KEYS")" ] || printf '\\n'; } > "$STAGE/deploy-keys.orig"
    if ! LC_ALL=C grep -aFxq -- "$DEPLOY_NEW" "$DEPLOY_KEYS" \\
      && LC_ALL=C awk -v o="$DEPLOY_OLD" -v n="$DEPLOY_NEW" '$0 == n { print o; next } { print }' "$DEPLOY_STAGED" | cmp -s - "$STAGE/deploy-keys.orig"; then
      put "$DEPLOY_KEYS" 600 "$(stat -c %U:%G "$DEPLOY_KEYS")" && echo "[~] deploy key: forwarding grant removed"
    else
      rm -f -- "$DEPLOY_STAGED"
      echo "[warn] deploy key: rewriting its line in $DEPLOY_KEYS would change more than that line; left untouched" >&2
    fi
  fi
  if [ -f "$DEPLOY_KEYS" ] && [ "$(LC_ALL=C grep -aF -- ${sq(blob)} "$DEPLOY_KEYS" | LC_ALL=C grep -ac 'port-forwarding' || true)" != 0 ]; then
    echo "[warn] deploy key: a line of $DEPLOY_KEYS for it still allows port forwarding; nothing needs it now — edit it to '${DEPLOY_KEY_OPTIONS} <key>' by hand" >&2
  else
    echo "[=] deploy key: no forwarding grant"
  fi
fi
`;
}

/**
 * The whole convergent host state, as one idempotent script.
 *
 * Every step is written so that a second run changes nothing and a drifted host
 * is repaired: `id -u` before `useradd`, `install -d` (which re-applies owner
 * and mode), `put` for every file write, package installs guarded on what is
 * actually present, and ufw / Caddy's reload / the unit restart each gated on a
 * read of the host's own state.
 */
export function convergeScript(opts: {
  install: InstallLayout;
  hostnames: string[];
  loopbackPort: number;
  /** What visitors reach first (the deployment's `edge`). */
  edge: DeploymentEdge;
  sshPort: number;
  sshUser: string;
  /**
   * The deploy secrets this deployment's credentials must hold — KEYS only. The
   * values never pass through here: they arrive on the script's stdin
   * (`SECRET_ENV_SH`), so the generated script cannot contain one.
   */
  secretKeys: readonly string[];
  /**
   * The approved deploy secrets converge reads itself (`for: "box"`) — KEYS
   * only, values on stdin like the app's. Never installed as credentials.
   */
  boxSecretKeys: readonly string[];
  /**
   * The `authorized_keys` line of the server's inspect key — the agents'
   * read-only tier (apps/deploy/box-access), installed and self-tested by
   * steps 10 and 11.
   */
  inspectPublicKey: string;
  /** Tiers 2 and 3 (apps/deploy/box-access): steps 12 and 13. */
  windows: {
    serverId: string;
    sitePublicKey: string;
    rootOpPublicKey: string;
    rootOpComment: string;
    approvers: readonly BoxApprover[];
    /** The unexpired approver changes main had applied, read in the same snapshot as `approvers`. */
    consumedApproverChanges: readonly ConsumedApproverChange[];
  };
  /**
   * The link key (apps/deploy/box-link/link-key): its public line and every
   * deployment's loopback port on this server — the only forwards its line
   * permits. Installed by step 14; checked from the computer after the script.
   */
  link: { publicKey: string; loopbackPorts: readonly number[] };
  /**
   * The deploy key's public line as the servers registry holds it
   * (`ssh-ed25519 <base64> <comment>`), or null when none is recorded:
   * step 15 retires the forwarding grant an older install command gave it.
   */
  deployPublicKey: string | null;
}): string {
  const {
    install,
    hostnames,
    loopbackPort,
    edge,
    sshPort,
    sshUser,
    secretKeys,
    boxSecretKeys,
    inspectPublicKey,
    windows,
    link,
    deployPublicKey,
  } = opts;
  const caddyfile = "/etc/caddy/Caddyfile";
  const keyring = "/usr/share/keyrings/caddy-stable-archive-keyring.gpg";
  const sourceList = "/etc/apt/sources.list.d/caddy-stable.list";
  // The signed-by path is spelled INSIDE the apt source line, so it is derived
  // from the same constant rather than typed twice.
  const debLine = `deb [signed-by=${keyring}] https://dl.cloudsmith.io/public/caddy/stable/deb/debian any-version main`;
  const firewallRule = `${sshPort},80,443/tcp`;
  // HTTP/3: Caddy serves QUIC on UDP 443 and advertises it on every response
  // (`Alt-Svc: h3=":443"`, its default). A firewall that drops it leaves every
  // browser that read the advert trying a protocol the host never answers.
  const quicRule = "443/udp";

  return `${REMOTE_SCRIPT_SHEBANG}
# GENERATED by \`./equin deploy converge\` — do NOT edit on the host.
# It is regenerated from the deployment row and re-uploaded on every converge,
# so any edit here is silently discarded. Change the deployment instead.
${REMOTE_SCRIPT_STRICT_SH}
# Everything this script says goes to stderr: \`sshRun\`'s failure result carries
# stderr ONLY, so progress written to stdout would be dropped on exactly the run
# a human needs to read. Command substitutions are unaffected (each sets up its
# own stdout), which is what keeps \`$(...)\` reads below working.
exec 1>&2

# The approved deploy secrets, read from stdin FIRST — before any command that
# could consume it — and stdin closed after. See \`SECRET_ENV_SH\`.
SECRET_KEYS=${sq(secretKeys.join(" "))}
BOX_SECRET_KEYS=${sq(boxSecretKeys.join(" "))}
${SECRET_ENV_SH}
SECRET_ENV_LINES="$(render_secret_env)"
exec </dev/null

C=${sq(install.compositionId)}
RUN_USER=${sq(install.runUser)}
UNIT=${sq(install.unit)}
INSTALL_ROOT=${sq(INSTALL_ROOT)}
INSTALL_DIR=${sq(install.installDir)}
RELEASES_DIR=${sq(install.releasesDir)}
RUNTIME_DIR=${sq(install.runtimeDir)}
DATA_DIR=${sq(install.dataDir)}
ENV_FILE=${sq(install.envFile)}
CRED_DIR=${sq(install.credentialsDir)}
DROPIN=${sq(install.credentialsDropIn)}
DROPIN_DIR=${sq(dirname(install.credentialsDropIn))}
UNIT_PATH=${sq(UNIT_TEMPLATE_PATH)}
CADDYFILE=${sq(caddyfile)}
CADDY_SITES=${sq(CADDY_SITES_DIR)}
SITE=${sq(install.caddySitePath)}
ACCESS_LOG=${sq(install.edgeAccessLogPath)}
LISTEN_PORT=${sq(String(loopbackPort))}
CADDY_KEYRING=${sq(keyring)}
CADDY_LIST=${sq(sourceList)}
FIREWALL_RULE=${sq(firewallRule)}
SSH_RULE=${sq(`${sshPort}/tcp`)}
QUIC_RULE=${sq(quicRule)}

# Converge runs as the server's LOGIN user because it creates users and writes
# /etc. The RUN user is a different, unprivileged, derived one. runScript
# refuses a login user that is not root before this script starts
# (locked-script.ts).
export DEBIAN_FRONTEND=noninteractive
${APT_GET_SH}

${PUT_HELPER_SH}

# ── 1. The run user. Derived from the composition name, never read from a
#       field, so it can never be root — which is what makes initdb legal.
${serviceAccountSh({
  name: install.runUser,
  home: { path: `/home/${install.runUser}`, create: true },
  shell: "/bin/sh",
  login: "none",
})}
# ── 2. The dir layout. \`install -d\` re-applies owner and mode on every run, so
#       a hand-chowned dir converges back — and changes nothing observable (no
#       mtime bump) when they already match, which is why this step's "[=]" is
#       true without a comparison of its own. data/ is 750: it holds the
#       Postgres cluster, the config tree and the logs, and only root and the
#       run user have any business there.
#
#       Root writes only where the run user cannot. The install dir, releases/
#       and every release in it are root's: root writes there (the env file,
#       the credentials, \`current\`, the uploaded bundle, a release's
#       extract-dir), and a dir the run user could write would let it plant a
#       symlink root then writes through — from the run user (the app, or an
#       agent's tier-2 window) to root. The run user writes runtime/ (its
#       extractions) and data/ only, and root acts in those as the run user
#       (runuser), never as itself.
#       A box converged before this rule had the install dir owned by the run
#       user. Root takes the install dir first, so nothing in it can be swapped
#       after the checks below; then a dir root is about to take over being a
#       symlink, or an entry root did not make (every one root makes is
#       root's), means something was planted, so stop rather than follow it.
not_a_symlink() {
  if [ -L "$1" ]; then
    echo "converge: $1 is a symlink ($(readlink "$1")), not the dir it must be — refusing to follow it as root; inspect the box" >&2
    exit 1
  fi
}
not_a_symlink "$INSTALL_ROOT"
not_a_symlink "$INSTALL_DIR"
install -d -m 755 -o root -g root "$INSTALL_ROOT"
install -d -m 755 -o root -g root "$INSTALL_DIR"
for d in "$RELEASES_DIR" "$RUNTIME_DIR" "$DATA_DIR"; do not_a_symlink "$d"; done
planted="$(find "$INSTALL_DIR" -mindepth 1 -maxdepth 1 ! -uid 0 ! -path "$RELEASES_DIR" ! -path "$RUNTIME_DIR" ! -path "$DATA_DIR" -print -quit)"
if [ -n "$planted" ]; then
  echo "converge: $planted is in $INSTALL_DIR but not root's — root writes there, so it does not follow what another user put there; inspect the box" >&2
  exit 1
fi
install -d -m 755 -o root -g root "$RELEASES_DIR"
install -d -m 755 -o "$RUN_USER" -g "$RUN_USER" "$RUNTIME_DIR"
install -d -m 750 -o "$RUN_USER" -g "$RUN_USER" "$DATA_DIR"
# Releases shipped before the rule were chowned to the run user. Taken over
# by ONE recursive walk each: GNU chown/chmod -R step from each dir they hold
# open (fts, *at calls) and never follow a symlink below the top, so an entry
# swapped mid-walk cannot steer them; -h changes a symlink itself. The check
# between them proves nothing the run user made mid-walk is left, before the
# mode pass. Nothing to do on a converged box. Root-owned is not trusted: the
# run user could rewrite these releases until now, and nothing runs one as
# root (the unit and \`as_app\` run it as the run user).
not_root_owned() { find "$RELEASES_DIR" -mindepth 1 \\( ! -uid 0 -o ! -gid 0 \\) -print -quit; }
# Assigned, not tested inline: a find that fails then stops the script.
left="$(not_root_owned)"
if [ -n "$left" ]; then
  # Shut for the takeover: a dir the run user left 0777 can no longer be
  # reached to swap an entry while the walks run. Briefly 0700, then 0755.
  chmod 700 "$RELEASES_DIR"
  chown -R -h root:root "$RELEASES_DIR"
  left="$(not_root_owned)"
  if [ -n "$left" ]; then
    echo "converge: $RELEASES_DIR still holds entries root does not own ($left) — something wrote there while converge took it over; inspect the box" >&2
    exit 1
  fi
  chmod -R go-w "$RELEASES_DIR"
  chmod 755 "$RELEASES_DIR"
  echo "[~] releases under $RELEASES_DIR are root's"
fi
echo "[=] layout under $INSTALL_DIR"

# ── 3. Base packages. curl is needed by ship's health gate and diffutils by
#       \`put\` above; ufw and the rest are in the Ubuntu base image. All are
#       no-ops when present, and apt does no work at all when nothing is
#       missing. This runs BEFORE the first \`put\` so the helper's one
#       dependency (\`cmp\`) is never an assumption.
missing=""
for p in curl ca-certificates gnupg ufw diffutils acl unattended-upgrades; do
  dpkg-query -W -f='\${Status}' "$p" 2>/dev/null | grep -q 'install ok installed' || missing="$missing $p"
done
if [ -n "$missing" ]; then
  echo "[+] installing:$missing"
  apt-get update -qq
  apt-get install -y --no-install-recommends $missing
else
  echo "[=] base packages present"
fi

# ── 3a. Updates: every update, Caddy's included, not only security fixes.
#       See \`UPDATE_POLICY_SH\`.
${UPDATE_POLICY_SH}${
  edge === "cloudflare"
    ? `
# ── 3b. The edge is Cloudflare: read the ranges its proxies connect from, which
#       both Caddy's trust list (step 5) and the firewall (step 7) are built
#       from. Before any write, so a failed read changes nothing.
${CLOUDFLARE_RANGES_SH}`
    : ""
}
# ── 4. The EnvironmentFile: the per-DEPLOYMENT values the shared unit template
#       cannot hold — today the listen address and the public hostnames. NEVER a secret: those are
#       credentials (step 4b). See the plan, §What goes in \`env\`.
#       0600 root:$RUN_USER is safe because systemd (pid 1, root) reads
#       EnvironmentFile BEFORE dropping to User=, so the service never needs
#       read access itself. The umask is scoped to a SUBSHELL so the staged file
#       is never briefly world-readable, without leaking 077 into the 0644 /etc
#       writes below.
(
  umask 077
  {
    echo "# GENERATED by \\\`./equin deploy converge\\\` — do not edit."
    echo "${envName("LISTEN")}=${listenAddress(loopbackPort)}"
${
  hostnames.length > 0
    ? `    echo "${envName("PUBLIC_HOSTS")}=${hostnames.join(",")}"\n`
    : ""
}  } > "$(staged "$ENV_FILE")"
)
if put "$ENV_FILE" 600 "root:$RUN_USER"; then
  echo "[~] wrote $ENV_FILE (${envName("LISTEN")}=${listenAddress(loopbackPort)})"
else
  echo "[=] $ENV_FILE (${envName("LISTEN")}=${listenAddress(loopbackPort)})"
fi

# ── 4b. The deploy secrets this deployment's closure declares and the user
#       APPROVED for it (read from stdin above), as encrypted systemd
#       credentials (${secretKeys.length > 0 ? secretKeys.join(" ") : "none"}). A secret
#       no longer required is removed. See \`SECRET_CREDENTIALS_SH\`.
${SECRET_CREDENTIALS_SH}

# ── 4c. Ubuntu Pro and Livepatch, when the user gave a Pro token (a deploy
#       secret for the box, apps/deploy/box-os UBUNTU_PRO_TOKEN). Without
#       one, nothing about Pro is touched.
${ubuntuProConvergeSh()}
# ── 4d. The weekly reboot window (apps/deploy/box-os BOX_REBOOT_WINDOW): the
#       only reboot equin schedules, and only when an update asked for one.
${rebootWindowConvergeSh()}
# ── 5. Caddy terminates TLS in front; the gateway stays plain HTTP on
#       loopback. The site file is only written when this deployment declares a
#       hostname — a hostname-less deployment is loopback-only and needs no
#       Caddy. \`caddy_changed\` is what decides whether Caddy is reloaded at
#       all: a reload nobody needs is still a reload of a live edge.
caddy_changed=0
${
  hostnames.length > 0
    ? `# Caddy is NOT in Ubuntu 24.04's archives, so a bare \`apt-get install -y caddy\`
# fails on a fresh image: the official repo goes in first. The key is fetched
# once (a dearmored key is deterministic, so re-fetching would change nothing);
# the source line is staged every run and \`put\` drops it when identical.
if [ ! -s "$CADDY_KEYRING" ]; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o "$CADDY_KEYRING.new"
  chmod 644 "$CADDY_KEYRING.new"
  mv -f "$CADDY_KEYRING.new" "$CADDY_KEYRING"
  echo "[+] caddy apt signing key"
fi
printf '%s\\n' ${sq(debLine)} > "$(staged "$CADDY_LIST")"
if put "$CADDY_LIST" 644 -; then
  echo "[~] wrote $CADDY_LIST"
else
  echo "[=] $CADDY_LIST"
fi
if ! command -v caddy >/dev/null 2>&1; then
  echo "[+] installing caddy"
  apt-get update -qq
  apt-get install -y caddy
else
  echo "[=] caddy present"
fi

install -d -m 755 "$CADDY_SITES"
cat > "$(staged "$SITE")" <<'CADDY_SITE_EOF'
${caddySite(hostnames, loopbackPort, install.edgeAccessLogPath, edge, install.compositionId)}CADDY_SITE_EOF
# 0644: the caddy unit runs as User=caddy and must be able to READ its own site.
if put "$SITE" 644 -; then
  caddy_changed=1
  echo "[~] wrote $SITE"
else
  echo "[=] $SITE"
fi
# The site's access log is written by the caddy unit's own user — but the
# \`caddy validate\` below runs as root and opens the log too, creating a
# missing one root-owned 0600, which the running caddy then cannot open: the
# reload fails with "permission denied" (applying the log by hand on equin.ai,
# 2026-11-19). So the file exists, caddy-owned, before anything opens it.
if [ "$(stat -c %U:%G "$ACCESS_LOG" 2>/dev/null)" = caddy:caddy ]; then
  echo "[=] $ACCESS_LOG"
else
  install -d -o caddy -g caddy -m 755 "$(dirname "$ACCESS_LOG")"
  touch "$ACCESS_LOG"
  chown caddy:caddy "$ACCESS_LOG"
  chmod 600 "$ACCESS_LOG"
  echo "[~] $ACCESS_LOG owned by caddy"
fi`
    : `if [ -e "$SITE" ]; then
  rm -f "$SITE"
  caddy_changed=1
  echo "[-] removed $SITE (this deployment declares no hostname)"
else
  echo "[=] no Caddy site (this deployment declares no hostname)"
fi`
}

# The root Caddyfile is OURS: converge owns it so the sites dir is genuinely
# imported (the distro default ships an unrelated \`:80\` site and no import we
# can rely on). Written from what is actually in the sites dir, because Caddy
# errors on an import glob that matches nothing — with no sites at all the
# config is deliberately empty, which is exactly "this box serves no hostname".
if command -v caddy >/dev/null 2>&1; then
  if ls "$CADDY_SITES"/*.caddy >/dev/null 2>&1; then
    { printf '%s\\n' '# GENERATED by ./equin deploy converge — do not edit.'; ${caddyGlobalOptionsSh(edge)}printf '%s\\n' "import $CADDY_SITES/*.caddy"; } > "$(staged "$CADDYFILE")"
  else
    printf '%s\\n' '# GENERATED by ./equin deploy converge — no deployment on this host declares a hostname.' > "$(staged "$CADDYFILE")"
  fi
  if put "$CADDYFILE" 644 -; then
    caddy_changed=1
    echo "[~] wrote $CADDYFILE"
  else
    echo "[=] $CADDYFILE"
  fi
  # Validation is a GUARD, not an action, so it runs every time — but silently
  # unless it fails, or a no-op converge would print a wall of "Valid
  # configuration" it did not need to say.
  if ! caddy_check="$(caddy validate --config "$CADDYFILE" 2>&1)"; then
    printf '%s\\n' "$caddy_check" >&2
    exit 1
  fi
  systemctl is-enabled --quiet caddy || systemctl enable caddy >/dev/null 2>&1
  if ! systemctl is-active --quiet caddy; then
    systemctl start caddy
    echo "[+] started caddy"
  elif [ "$caddy_changed" -eq 1 ]; then
    systemctl reload caddy
    echo "[~] reloaded caddy"
  else
    echo "[=] caddy is serving the current config"
  fi
fi

# ── 6. The systemd unit. Reboot survival, crash restart, journald log rotation
#       and the enforced run user all fall out of it — which is why it is the
#       primitive rather than a wrapper script. A CHANGED unit needs the restart
#       in step 8 as much as a changed env does: \`daemon-reload\` alone does
#       nothing for the process already running under the old one.
cat > "$(staged "$UNIT_PATH")" <<'UNIT_EOF'
${unitTemplate()}UNIT_EOF
if put "$UNIT_PATH" 644 -; then
  systemctl daemon-reload
  echo "[~] wrote $UNIT_PATH (daemon-reload)"
else
  echo "[=] $UNIT_PATH"
fi
if systemctl is-enabled --quiet "$UNIT"; then
  echo "[=] $UNIT enabled"
else
  systemctl enable "$UNIT" >/dev/null 2>&1
  echo "[+] enabled $UNIT"
fi

# ── 7. The firewall. ONE multiport rule (a multiport \`ufw allow\` REQUIRES a
#       protocol — bare \`22,80,443\` is rejected) added BEFORE \`--force
#       enable\`, so the SSH session converge is running over survives it. The
#       SSH port comes from the server row, not the literal 22: allowing only 22
#       on a box whose sshd listens elsewhere would lock us out permanently.
#
#       Applying is harmless when it is already applied — but SAYING "[=]"
#       while re-applying is the same dishonesty the file writes above dropped,
#       so the state is read first and the commands are skipped when the
#       host already matches.
#
#       UDP 443 is HTTP/3, which Caddy serves and advertises by default
#       (\`Alt-Svc: h3\`): dropping it left browsers trying QUIC the host
#       never answered.
${edge === "cloudflare" ? CLOUDFLARE_FIREWALL_SH : DIRECT_FIREWALL_SH}
# ── 8. Restart ONLY when the running process predates its configuration.
${RESTART_GATE_SH}
# ── 9. The invalid-packet watch (a temporary measurement — INVALID_WATCH).
${edge === "cloudflare" && INVALID_WATCH ? INVALID_WATCH_SH : INVALID_WATCH_REMOVE_SH}

${inspectAccessConvergeSh({ publicKey: inspectPublicKey, installRoot: INSTALL_ROOT, postgres: RELEASE_POSTGRES })}
${inspectSelfTestSh({ postgres: RELEASE_POSTGRES })}
${windowAccessConvergeSh({ ...windows, site: install.compositionId, installRoot: INSTALL_ROOT, postgres: RELEASE_POSTGRES })}
${windowSelfTestSh({ ...windows, site: install.compositionId })}
${linkAccessConvergeSh(link)}
${deployKeyForwardingRetireSh({ sshUser, deployPublicKey })}
echo "[done] converged $C"
`;
}
