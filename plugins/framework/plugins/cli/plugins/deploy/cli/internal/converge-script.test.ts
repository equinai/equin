/**
 * The converge script only ever executes on a remote host, behind an scp and a
 * 15-minute budget — so without these tests a shell typo in it is discovered in
 * production, and its idempotence is discoverable only by watching a live site
 * restart. Both are checkable here:
 *
 * - `bash -n` parses the generated script (both branches of the hostname
 *   conditional), which is the check a live host would otherwise perform.
 * - `PUT_HELPER_SH` is sourced into a real bash and run against real files. It
 *   is the linchpin of the whole fix: the restart gate reads mtimes, and mtimes
 *   only mean anything because `put` leaves an unchanged file alone.
 */
import { afterAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  REMOTE_SCRIPT_SHEBANG,
  deriveInstall,
} from "@plugins/apps/plugins/deploy/plugins/deployments/core";
import { envName } from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import { HOST_ONLY_PREFIX } from "@plugins/apps/plugins/deploy/plugins/analytics/plugins/host-only/core";
import { PUT_HELPER_SH } from "@plugins/apps/plugins/deploy/plugins/box-access/core";
import {
  RESTART_GATE_SH,
  DEPLOY_KEY_OPTIONS,
  LEGACY_DEPLOY_KEY_OPTIONS,
  deployKeyForwardingRetireSh,
  SECRET_CREDENTIALS_SH,
  caddySite,
  GATEWAY_API_PREFIX,
  EDGE_RESTART_HOLD_SEC,
  EDGE_STREAM_CLOSE_DELAY_HOURS,
  convergeScript,
  CLOUDFLARE_MIN_RANGES,
  CLOUDFLARE_RANGES_SH,
  caddyGlobalOptionsSh,
  EDGE_DOCUMENT_MAX_AGE_SEC,
  EDGE_DOCUMENT_STALE_SEC,
  EDGE_DOCUMENT_ERROR_STALE_SEC,
  edgeDocumentCacheTag,
  INVALID_WATCH,
  INVALID_WATCH_REMOVE_SH,
  INVALID_WATCH_SH,
  INVALID_WATCH_TABLE,
  APT_GET_SH,
  APT_LOCK_TIMEOUT_SEC,
  UPDATE_POLICY_APT_CONF,
  UPDATE_POLICY_SH,
} from "./converge-script";
import {
  rebootWindowConvergeSh,
  ubuntuProConvergeSh,
} from "@plugins/apps/plugins/deploy/plugins/box-os/core";
import type { DeploymentEdge } from "@plugins/apps/plugins/deploy/plugins/deployments/core";

const tmp = mkdtempSync(join(tmpdir(), "converge-script-test-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const script = (hostnames: string[], edge: DeploymentEdge = "direct") =>
  convergeScript({
    install: deriveInstall("website"),
    hostnames,
    loopbackPort: 9100,
    edge,
    sshPort: 22,
    sshUser: "root",
    secretKeys: ["RESEND_API_KEY"],
    boxSecretKeys: [],
    inspectPublicKey:
      "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeKeyForTests equin-inspect-srv-test",
    windows: {
      serverId: "srv-test",
      sitePublicKey:
        "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeKeyForTests equin-site-srv-test",
      rootOpPublicKey:
        "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeKeyForTests equin-root-op-srv-test",
      rootOpComment: "equin-root-op-srv-test",
      approvers: [],
      consumedApproverChanges: [],
    },
    link: {
      publicKey:
        "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeKeyForTests equin-link-srv-test",
      loopbackPorts: [9100],
    },
    deployPublicKey: null,
  });

// The scripts run on Linux hosts, whose GNU `mktemp -d` makes its dir under
// $TMPDIR. macOS's ignores TMPDIR for the per-user temp dir
// (/var/folders/…/T), outside this run's temp root — which leaks it past the
// run and, inside Claude Code's Bash sandbox, is refused. So on macOS the
// snippets get a `mktemp` that answers a bare `-d` as GNU's does.
const gnuBin = join(tmp, "gnu-bin");
if (process.platform === "darwin") {
  const systemMktemp = Bun.which("mktemp");
  if (systemMktemp === null) throw new Error("no mktemp on PATH");
  mkdirSync(gnuBin);
  writeFileSync(
    join(gnuBin, "mktemp"),
    `#!/bin/sh
if [ "$#" -eq 1 ] && [ "$1" = "-d" ]; then
  exec "${systemMktemp}" -d "\${TMPDIR:-/tmp}/tmp.XXXXXXXXXX"
fi
exec "${systemMktemp}" "$@"
`,
    { mode: 0o755 },
  );
}

/** Run one bash snippet, returning its status and streams. */
async function bash(
  source: string,
  opts: { cwd?: string } = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
  const proc = Bun.spawn(["bash", "-c", source], {
    cwd: opts.cwd ?? tmp,
    env:
      process.platform === "darwin"
        ? { ...process.env, PATH: `${gnuBin}:${process.env.PATH}` }
        : process.env,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { code, stdout, stderr };
}

describe("caddySite", () => {
  test("refuses the host-only routes publicly, ahead of the proxy", () => {
    expect(
      caddySite(
        ["equin.dev", "www.equin.dev"],
        9100,
        "/var/log/caddy/website.access.log",
        "direct",
        "website",
      ),
    ).toBe(
      `equin.dev, www.equin.dev {
\tlog {
\t\toutput file /var/log/caddy/website.access.log {
\t\t\tmode 0640
\t\t\troll_size 100MiB
\t\t\troll_keep 30
\t\t\troll_keep_for 336h
\t\t}
\t\tformat filter {
\t\t\trequest>headers delete
\t\t\trequest>tls delete
\t\t\tresp_headers delete
\t\t\trequest>remote_ip ip_mask {
\t\t\t\tipv4 24
\t\t\t\tipv6 48
\t\t\t}
\t\t\trequest>client_ip ip_mask {
\t\t\t\tipv4 24
\t\t\t\tipv6 48
\t\t\t}
\t\t}
\t}
\tencode zstd gzip
\trespond /api/host-only/* 404
\trespond /gateway/* 404
\theader Strict-Transport-Security "max-age=31536000"
\theader /assets/* Cache-Control "public, max-age=31536000, immutable"
\treverse_proxy 127.0.0.1:9100 {
\t\tlb_try_duration ${EDGE_RESTART_HOLD_SEC}s
\t\tlb_try_interval 250ms
\t\tstream_close_delay ${EDGE_STREAM_CLOSE_DELAY_HOURS}h
\t}
}
`,
    );
  });

  test("refuses the gateway's control API publicly", () => {
    expect(
      caddySite(
        ["a.example"],
        9100,
        "/var/log/caddy/a.access.log",
        "direct",
        "a",
      ),
    ).toContain(`respond ${GATEWAY_API_PREFIX}* 404`);
  });

  test("the refused path is the prefix hostOnly() guards", () => {
    expect(
      caddySite(
        ["a.example"],
        9100,
        "/var/log/caddy/a.access.log",
        "direct",
        "a",
      ),
    ).toContain(`respond ${HOST_ONLY_PREFIX}* 404`);
  });
});

describe("caddySite behind Cloudflare", () => {
  const site = caddySite(
    ["equin.ai"],
    9100,
    "/var/log/caddy/website.access.log",
    "cloudflare",
    "website",
  );
  const edgeCacheLines = `\t@edge_documents not path /api/* /ws/* /gateway/* /_gateway/hold/*
\theader @edge_documents {
\t\tCloudflare-CDN-Cache-Control "max-age=${EDGE_DOCUMENT_MAX_AGE_SEC}, stale-while-revalidate=${EDGE_DOCUMENT_STALE_SEC}, stale-if-error=${EDGE_DOCUMENT_ERROR_STALE_SEC}"
\t\tCache-Tag "equin-documents-website"
\t\tmatch {
\t\t\tstatus 200 304
\t\t\theader Cache-Control no-cache
\t\t}
\t}
`;

  test("keeps what the origin revalidates at the edge, tagged for ship's purge", () => {
    expect(site).toContain(edgeCacheLines);
    expect(site).toContain(`Cache-Tag "${edgeDocumentCacheTag("website")}"`);
  });

  test("the edge copy outlives no address the origin keeps", () => {
    expect(EDGE_DOCUMENT_MAX_AGE_SEC + EDGE_DOCUMENT_STALE_SEC).toBeLessThan(
      24 * 60 * 60,
    );
    expect(
      EDGE_DOCUMENT_MAX_AGE_SEC + EDGE_DOCUMENT_ERROR_STALE_SEC,
    ).toBeLessThan(24 * 60 * 60);
  });

  test("answers from the edge copy while the origin is down, outlasting revalidation", () => {
    expect(site).toContain(`stale-if-error=${EDGE_DOCUMENT_ERROR_STALE_SEC}"`);
    expect(EDGE_DOCUMENT_ERROR_STALE_SEC).toBeGreaterThan(
      EDGE_DOCUMENT_STALE_SEC,
    );
  });

  test("forwards the visitor as the one X-Forwarded-For hop", () => {
    expect(site).toContain(
      "\treverse_proxy 127.0.0.1:9100 {\n\t\theader_up X-Forwarded-For {client_ip}\n",
    );
  });

  test("differs from the direct block by that line and the edge cache only", () => {
    expect(
      site
        .replace("\t\theader_up X-Forwarded-For {client_ip}\n", "")
        .replace(edgeCacheLines, ""),
    ).toBe(
      caddySite(
        ["equin.ai"],
        9100,
        "/var/log/caddy/website.access.log",
        "direct",
        "website",
      ),
    );
  });

  test("a direct edge caches no document at a CDN", () => {
    expect(
      caddySite(
        ["equin.ai"],
        9100,
        "/var/log/caddy/w.log",
        "direct",
        "website",
      ),
    ).not.toContain("CDN-Cache-Control");
  });
});

describe("the edge in the converge script", () => {
  test("a direct edge never reads Cloudflare's ranges nor trusts a proxy", () => {
    const text = script(["equin.ai"], "direct");
    expect(text).not.toContain("cloudflare.com/ips");
    expect(text).not.toContain("trusted_proxies");
    expect(text).not.toContain("header_up X-Forwarded-For");
    expect(caddyGlobalOptionsSh("direct")).toBe("");
  });

  test("a cloudflare edge reads the ranges before any Caddy or firewall write", () => {
    const text = script(["equin.ai"], "cloudflare");
    const fetchAt = text.indexOf(CLOUDFLARE_RANGES_SH);
    expect(fetchAt).toBeGreaterThan(-1);
    expect(fetchAt).toBeLessThan(text.indexOf('"$CADDY_SITES"/*.caddy'));
    expect(fetchAt).toBeLessThan(text.indexOf("ufw --force enable"));
  });

  test("a cloudflare edge admits 80/443 from the ranges only, and no QUIC", () => {
    const text = script(["equin.ai"], "cloudflare");
    expect(text).toContain('ufw allow proto tcp from "$r" to any port 80,443');
    expect(text).not.toContain('ufw allow "$FIREWALL_RULE"');
    expect(text).not.toContain('ufw allow "$QUIC_RULE"');
    expect(text).toContain('ufw allow "$SSH_RULE"');
  });

  test("the global options trust Cloudflare and read CF-Connecting-IP", async () => {
    const result = await bash(
      `CF_RANGES='173.245.48.0/20 2400:cb00::/32'; ${caddyGlobalOptionsSh("cloudflare")}`,
    );
    expect(result.code).toBe(0);
    expect(result.stdout).toBe(
      "{\n\tservers {\n\t\ttrusted_proxies static 173.245.48.0/20 2400:cb00::/32\n\t\tclient_ip_headers CF-Connecting-IP\n\t}\n}\n",
    );
  });
});

describe("the invalid-packet watch (temporary measurement)", () => {
  /** Runs INVALID_WATCH_SH with put / nft stubbed; returns the staged ruleset and the nft calls. */
  async function runWatch(opts: { changed: boolean; tablePresent: boolean }) {
    const dir = mkdtempSync(join(tmp, "watch-"));
    const result = await bash(
      `set -euo pipefail
CF_RANGES='173.245.48.0/20 103.21.244.0/22 2400:cb00::/32'
staged() { printf '%s/staged' "${dir}"; }
put() { ${opts.changed ? "return 0" : "return 1"}; }
mkdir() { :; }
nft() {
  echo "$*" >> "${dir}/nft.log"
  if [ "$1" = list ]; then ${opts.tablePresent ? "return 0" : "return 1"}; fi
}
${INVALID_WATCH_SH}`,
    );
    const read = (name: string) =>
      existsSync(join(dir, name)) ? readFileSync(join(dir, name), "utf8") : "";
    return { result, ruleset: read("staged"), nftCalls: read("nft.log") };
  }

  test("follows the flag on a cloudflare edge, after the restart gate, and is removed otherwise", () => {
    const cloudflare = script(["equin.ai"], "cloudflare");
    const step = INVALID_WATCH ? INVALID_WATCH_SH : INVALID_WATCH_REMOVE_SH;
    expect(cloudflare).toContain(step);
    expect(cloudflare.indexOf(step)).toBeGreaterThan(
      cloudflare.indexOf(RESTART_GATE_SH),
    );
    const direct = script(["equin.ai"], "direct");
    expect(direct).not.toContain(INVALID_WATCH_SH);
    expect(direct).toContain(INVALID_WATCH_REMOVE_SH);
  });

  test("counts and logs, and drops nothing", async () => {
    const { result, ruleset } = await runWatch({
      changed: true,
      tablePresent: false,
    });
    expect(result.code).toBe(0);
    expect(ruleset).toContain("policy accept;");
    expect(ruleset).not.toMatch(/\b(drop|reject)\b/);
    expect(ruleset).toContain(
      "elements = { 173.245.48.0/20, 103.21.244.0/22 }",
    );
    expect(ruleset).toContain("elements = { 2400:cb00::/32 }");
    expect(ruleset).toContain('log prefix "equin-invalid cf: "');
  });

  test("loads when the ruleset changed or the table is missing, never otherwise", async () => {
    const changed = await runWatch({ changed: true, tablePresent: true });
    expect(changed.nftCalls).toContain("-f /etc/equin/invalid-watch.nft");
    const missing = await runWatch({ changed: false, tablePresent: false });
    expect(missing.nftCalls).toContain("-f /etc/equin/invalid-watch.nft");
    const same = await runWatch({ changed: false, tablePresent: true });
    expect(same.nftCalls).not.toContain("-f ");
    expect(same.result.stderr + same.result.stdout).toContain(
      `[=] invalid-packet watch: ${INVALID_WATCH_TABLE}`,
    );
  });

  test("removal deletes the table and its file when present, and is quiet when not", async () => {
    const dir = mkdtempSync(join(tmp, "unwatch-"));
    const file = "/etc/equin/invalid-watch.nft";
    const run = (tablePresent: boolean) =>
      bash(
        `set -euo pipefail
nft() {
  echo "$*" >> "${dir}/nft.log"
  if [ "$1" = list ]; then ${tablePresent ? "return 0" : "return 1"}; fi
}
${INVALID_WATCH_REMOVE_SH.replaceAll(file, `${dir}/watch.nft`)}`,
      );
    writeFileSync(join(dir, "watch.nft"), "x");
    const present = await run(true);
    expect(present.code).toBe(0);
    expect(readFileSync(join(dir, "nft.log"), "utf8")).toContain(
      `delete table ${INVALID_WATCH_TABLE}`,
    );
    expect(existsSync(join(dir, "watch.nft"))).toBe(false);
    rmSync(join(dir, "nft.log"));
    const absent = await run(false);
    expect(absent.code).toBe(0);
    expect(readFileSync(join(dir, "nft.log"), "utf8")).not.toContain("delete");
  });
});

describe("apt-get in the converge script", () => {
  test("is the waiting function before the first apt-get runs", () => {
    for (const text of [script(["equin.ai"], "cloudflare"), script([])]) {
      const defined = text.indexOf(APT_GET_SH);
      expect(defined).toBeGreaterThan(-1);
      const firstCall = text.search(/^\s*apt-get (update|install)/m);
      expect(firstCall).toBeGreaterThan(defined);
    }
  });

  test("waits for the box's own apt runs, then holds on the dpkg lock", async () => {
    const dir = mkdtempSync(join(tmp, "apt-"));
    mkdirSync(join(dir, "bin"));
    for (const cmd of ["systemd-run", "apt-get"]) {
      writeFileSync(
        join(dir, "bin", cmd),
        `#!/bin/sh\necho "${cmd} $*" >> "${dir}/calls.log"\n`,
      );
      chmodSync(join(dir, "bin", cmd), 0o755);
    }
    const result = await bash(
      `set -euo pipefail
PATH="${dir}/bin:$PATH"
${APT_GET_SH}
apt-get update -qq
apt-get install -y caddy`,
    );
    expect(result.code).toBe(0);
    const barrier =
      "systemd-run --quiet --wait --collect --property=After=apt-daily.service --property=After=apt-daily-upgrade.service true";
    expect(readFileSync(join(dir, "calls.log"), "utf8")).toBe(
      [
        barrier,
        `apt-get -o DPkg::Lock::Timeout=${APT_LOCK_TIMEOUT_SEC} update -qq`,
        barrier,
        `apt-get -o DPkg::Lock::Timeout=${APT_LOCK_TIMEOUT_SEC} install -y caddy`,
        "",
      ].join("\n"),
    );
  });
});

describe("box maintenance in the converge script", () => {
  test("Ubuntu Pro reads the delivered lines after the credentials step, then the reboot window", () => {
    const text = script(["equin.ai"], "cloudflare");
    const creds = text.indexOf(SECRET_CREDENTIALS_SH);
    const pro = text.indexOf(ubuntuProConvergeSh());
    const reboot = text.indexOf(rebootWindowConvergeSh());
    expect(creds).toBeGreaterThan(-1);
    expect(pro).toBeGreaterThan(creds);
    expect(reboot).toBeGreaterThan(pro);
    expect(text).toContain("BOX_SECRET_KEYS=''");
  });
});

describe("the update policy", () => {
  /** Runs UPDATE_POLICY_SH with put / systemctl stubbed; returns what it staged and called. */
  async function runPolicy(opts: { changed: boolean; timersOn: boolean }) {
    const dir = mkdtempSync(join(tmp, "policy-"));
    const result = await bash(
      `set -euo pipefail
staged() { printf '%s/%s' "${dir}" "$(printf '%s' "$1" | tr '/' '%')"; }
put() { ${opts.changed ? "return 0" : "return 1"}; }
systemctl() {
  echo "$*" >> "${dir}/systemctl.log"
  case "$1" in is-enabled|is-active) ${opts.timersOn ? "return 0" : "return 1"} ;; esac
}
${UPDATE_POLICY_SH}`,
    );
    const read = (name: string) =>
      existsSync(join(dir, name)) ? readFileSync(join(dir, name), "utf8") : "";
    return {
      result,
      aptConf: read(UPDATE_POLICY_APT_CONF.replaceAll("/", "%")),
      calls: read("systemctl.log"),
    };
  }

  test("takes the distro's updates and Caddy's repository, cleans kernels, never reboots", async () => {
    const { result, aptConf } = await runPolicy({
      changed: true,
      timersOn: true,
    });
    expect(result.code).toBe(0);
    expect(aptConf).toContain(
      `"origin=\${distro_id},archive=\${distro_codename}-updates";`,
    );
    expect(aptConf).toContain('"origin=cloudsmith/caddy/stable";');
    expect(aptConf).toContain('APT::Periodic::Unattended-Upgrade "1";');
    expect(aptConf).toContain(
      'Unattended-Upgrade::Remove-Unused-Kernel-Packages "true";',
    );
    expect(aptConf).toContain('Unattended-Upgrade::Automatic-Reboot "false";');
  });

  test("a changed file touches no timer or service", async () => {
    const { result, calls } = await runPolicy({
      changed: true,
      timersOn: true,
    });
    expect(result.code).toBe(0);
    for (const line of calls.trim().split("\n")) {
      expect(line).toMatch(
        /^is-(enabled|active) --quiet apt-daily(-upgrade)?\.timer$/,
      );
    }
  });

  test("an unchanged box says [=] and calls no systemctl but its reads", async () => {
    const { result, calls } = await runPolicy({
      changed: false,
      timersOn: true,
    });
    expect(result.code).toBe(0);
    expect(result.stderr + result.stdout).not.toMatch(/\[[~+]\]/);
    for (const line of calls.trim().split("\n")) {
      expect(line).toMatch(
        /^is-(enabled|active) --quiet apt-daily(-upgrade)?\.timer$/,
      );
    }
  });

  test("a disabled timer is turned back on", async () => {
    const { calls } = await runPolicy({ changed: false, timersOn: false });
    expect(calls).toContain("enable --now apt-daily.timer");
    expect(calls).toContain("enable --now apt-daily-upgrade.timer");
  });

  test("runs in the script before Caddy is installed, on every box", () => {
    for (const text of [script(["equin.ai"], "cloudflare"), script([])]) {
      expect(text).toContain(UPDATE_POLICY_SH);
      expect(text).toContain("acl unattended-upgrades; do");
    }
  });
});

describe("reading Cloudflare's ranges", () => {
  /**
   * Runs CLOUDFLARE_RANGES_SH with `curl` replaced by a stub that answers each
   * URL from a file (missing file = the fetch fails), then prints CF_RANGES.
   */
  async function readRanges(answers: { v4?: string; v6?: string }) {
    const dir = mkdtempSync(join(tmp, "cf-"));
    const bin = join(dir, "bin");
    mkdirSync(bin);
    if (answers.v4 !== undefined) writeFileSync(join(dir, "v4"), answers.v4);
    if (answers.v6 !== undefined) writeFileSync(join(dir, "v6"), answers.v6);
    writeFileSync(
      join(bin, "curl"),
      `${REMOTE_SCRIPT_SHEBANG}
url="\${@: -1}"
case "$url" in
  *ips-v4) f=${JSON.stringify(join(dir, "v4"))} ;;
  *ips-v6) f=${JSON.stringify(join(dir, "v6"))} ;;
  *) exit 22 ;;
esac
[ -f "$f" ] || exit 22
cat "$f"
`,
    );
    chmodSync(join(bin, "curl"), 0o755);
    return bash(
      // Progress goes to stderr, as the real script's \`exec 1>&2\` sends it.
      `set -euo pipefail; exec 3>&1 1>&2; PATH=${JSON.stringify(bin)}:"$PATH"\n${CLOUDFLARE_RANGES_SH}\nprintf '%s' "$CF_RANGES" >&3`,
    );
  }

  const v4 = Array.from(
    { length: CLOUDFLARE_MIN_RANGES },
    (_, i) => `10.${i}.0.0/16`,
  ).join("\n");

  test("a published list becomes one space-separated set", async () => {
    const result = await readRanges({ v4: `${v4}\n`, v6: "2400:cb00::/32\n" });
    expect(result.code).toBe(0);
    expect(result.stdout.split(" ")).toHaveLength(CLOUDFLARE_MIN_RANGES + 1);
    expect(result.stdout).toEndWith("2400:cb00::/32");
  });

  test("a failed fetch stops the script", async () => {
    const result = await readRanges({ v4 });
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain(
      "could not read Cloudflare's address ranges",
    );
  });

  test("a token that is not a CIDR stops the script", async () => {
    const result = await readRanges({ v4: `${v4}\n<html>`, v6: "" });
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain("not a CIDR");
  });

  test("a list shorter than Cloudflare publishes stops the script", async () => {
    const result = await readRanges({ v4: "10.0.0.0/8\n", v6: "" });
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain("published only 1 address ranges");
  });
});

describe("convergeScript (shell syntax)", () => {
  test("parses as bash — behind Cloudflare", async () => {
    const path = join(tmp, "converge-cloudflare.sh");
    writeFileSync(path, script(["equin.ai"], "cloudflare"));
    const result = await bash(`bash -n ${JSON.stringify(path)}`);
    expect(result.stderr).toBe("");
    expect(result.code).toBe(0);
  });

  for (const [label, hostnames] of [
    ["with hostnames", ["equin.ai", "www.equin.ai"]],
    ["without hostnames", []],
  ] as const) {
    test(`parses as bash — ${label}`, async () => {
      const path = join(tmp, `converge-${hostnames.length}.sh`);
      writeFileSync(path, script([...hostnames]));
      const result = await bash(`bash -n ${JSON.stringify(path)}`);
      expect(result.stderr).toBe("");
      expect(result.code).toBe(0);
    });
  }
});

/**
 * Root writes only where the run user cannot (step 2): the install dir and
 * releases/ are root's, and a dir root is about to take over that is a
 * symlink stops the converge before root follows it. The run user is the app
 * and an agent's tier-2 window, so a dir it could write is one where it could
 * plant a symlink root's write then follows.
 */
describe("convergeScript (root's dirs)", () => {
  const install = deriveInstall("website");

  test("the install dir and releases/ are root's; only runtime/ and data/ are the run user's", () => {
    const text = script(["equin.ai"]);
    for (const dir of ["$INSTALL_DIR", "$RELEASES_DIR"]) {
      expect(text).toContain(`install -d -m 755 -o root -g root "${dir}"`);
    }
    const runUserDirs = [
      ...text.matchAll(/^install -d .*-o "\$RUN_USER".*$/gm),
    ].map((m) => m[0]);
    expect(runUserDirs).toEqual([
      'install -d -m 755 -o "$RUN_USER" -g "$RUN_USER" "$RUNTIME_DIR"',
      'install -d -m 750 -o "$RUN_USER" -g "$RUN_USER" "$DATA_DIR"',
    ]);
  });

  /** Step 2 alone, its paths under `root`, `install` recorded instead of run. */
  async function step2(root: string) {
    const text = script(["equin.ai"]);
    const start = text.indexOf("# ── 2. The dir layout.");
    const end = text.indexOf("# ── 3.");
    expect(start).toBeGreaterThan(-1);
    const calls = join(root, "install-calls");
    const r = await bash(
      `set -euo pipefail
install() { echo "install $*" >> ${calls}; }
chown() { echo "chown $*" >> ${calls}; }
chmod() { echo "chmod $*" >> ${calls}; }
INSTALL_ROOT=${root}
INSTALL_DIR=${root}/${install.compositionId}
RELEASES_DIR=$INSTALL_DIR/releases
RUNTIME_DIR=$INSTALL_DIR/runtime
DATA_DIR=$INSTALL_DIR/data
RUN_USER=${install.runUser}
${text.slice(start, end)}`,
    );
    return {
      ...r,
      calls: existsSync(calls) ? readFileSync(calls, "utf8") : "",
    };
  }

  // This host is not root, so every entry here is "not root's" to find —
  // what a run user's entry is on the box.
  const layout = (name: string, extra: (dir: string) => void = () => {}) => {
    const root = join(tmp, `layout-${name}`);
    const dir = join(root, install.compositionId);
    for (const d of ["releases", "runtime", "data"]) {
      mkdirSync(join(dir, d), { recursive: true });
    }
    extra(dir);
    return root;
  };

  test("a layout of only its own dirs passes", async () => {
    const r = await step2(layout("clean"));
    expect(r.stderr).toBe("");
    expect(r.code).toBe(0);
  });

  test("an entry of the install dir root did not make stops converge", async () => {
    const r = await step2(
      layout("planted", (dir) => symlinkSync("/etc", join(dir, "credentials"))),
    );
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("credentials is in");
    expect(r.calls).not.toContain("-o svc-website");
  });

  test("old releases are taken over in one recursive walk, and converge stops if any is left", async () => {
    const r = await step2(
      layout("takeover", (dir) =>
        mkdirSync(join(dir, "releases", "release-1")),
      ),
    );
    // chown is stubbed, so the entry stays not root's: the check after the
    // walk must stop converge before the mode pass.
    expect(r.calls).toContain(
      `chown -R -h root:root ${join(tmp, "layout-takeover", install.compositionId, "releases")}\n`,
    );
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("still holds entries root does not own");
    expect(r.calls).not.toContain("chmod -R");
  });

  for (const swapped of ["runtime", "data", "releases"]) {
    test(`a ${swapped}/ swapped for a symlink stops converge before root touches it`, async () => {
      const root = join(tmp, `layout-${swapped}`);
      const dir = join(root, install.compositionId);
      const victim = join(root, "victim");
      mkdirSync(dir, { recursive: true });
      mkdirSync(victim);
      symlinkSync(victim, join(dir, swapped));
      const r = await step2(root);
      expect(r.code).toBe(1);
      expect(r.stderr).toContain(`${swapped} is a symlink`);
      // The install dir is taken first; nothing at or under the swapped one.
      expect(r.calls).toContain(`-o root -g root ${dir}\n`);
      expect(r.calls).not.toContain(`${dir}/`);
    });
  }
});

describe("convergeScript (idempotence contract)", () => {
  test("every generated file lands through put", () => {
    const text = script(["equin.ai"]);
    // `mv -f "…​.new"` outside the helper means a step that replaces its file
    // unconditionally — which would bump the mtime the restart gate reads.
    const rawMoves = [...text.matchAll(/^mv -f "\$[A-Z_]+\.new"/gm)];
    expect(rawMoves).toHaveLength(0);
    for (const target of [
      "$ENV_FILE",
      "$CADDY_LIST",
      "$SITE",
      "$CADDYFILE",
      "$UNIT_PATH",
      "$DROPIN",
    ]) {
      expect(text).toContain(`if put "${target}"`);
    }
  });

  test("the access log is caddy-owned before root's caddy validate can create it", () => {
    // validate (root) opening a missing log creates it root-owned 0600, and the
    // running caddy then fails to reload with "permission denied".
    const text = script(["equin.ai"]);
    const owned = text.indexOf('chown caddy:caddy "$ACCESS_LOG"');
    const validate = text.indexOf('caddy validate --config "$CADDYFILE"');
    expect(owned).toBeGreaterThan(-1);
    expect(owned).toBeLessThan(validate);
    expect(text).toContain(
      `ACCESS_LOG='${deriveInstall("website").edgeAccessLogPath}'`,
    );
  });

  test("the env file names the deployment's public hostnames, none when it has none", () => {
    const envBlock = (hosts: string[]) =>
      /\(\n {2}umask 077[\s\S]*?"\$\(staged "\$ENV_FILE"\)"\n\)/.exec(
        script(hosts),
      )?.[0];
    expect(envBlock(["equin.ai", "www.equin.ai"])).toContain(
      `echo "${envName("PUBLIC_HOSTS")}=equin.ai,www.equin.ai"`,
    );
    expect(envBlock([])).not.toContain("PUBLIC_HOSTS");
  });

  test("no secret is written into the env file", () => {
    const envBlock =
      /\(\n {2}umask 077[\s\S]*?"\$\(staged "\$ENV_FILE"\)"\n\)/.exec(
        script(["equin.ai"]),
      );
    expect(envBlock).not.toBeNull();
    expect(envBlock?.[0]).not.toContain("SECRET");
  });
});

/**
 * The credentials step, run for real against a stub `systemd-creds` (its
 * "ciphertext" is the name, the value and a nonce — randomized like the real
 * one, so equality can only come from decrypting) and a stub `systemctl`. What
 * is under test is the decision: what is (re)encrypted, kept, removed, which
 * drop-in lands, when systemd is reloaded — and that no value is ever an argv.
 */
describe("the deploy-secret credentials", () => {
  let caseIndex = 0;

  function sandbox() {
    const dir = join(tmp, `creds-${caseIndex++}`);
    const bin = join(dir, "bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(
      join(bin, "systemd-creds"),
      `#!/bin/bash
printf '%s\\n' "$*" >> ${JSON.stringify(join(dir, "argv.log"))}
verb=$1; name=\${2#--name=}
if [ "$verb" = encrypt ]; then
  name=\${3#--name=}; out=$5
  printf 'ENC:%s:%s:%s' "$name" "$(cat)" "$RANDOM$RANDOM" > "$out"
elif [ "$verb" = decrypt ]; then
  IFS=: read -r tag n v _ < "$3" || true
  [ "$tag" = ENC ] && [ "$n" = "$name" ] || exit 1
  printf '%s' "$v"
fi
`,
      { mode: 0o755 },
    );
    writeFileSync(
      join(bin, "systemctl"),
      `#!/bin/bash
printf '%s\\n' "$*" >> ${JSON.stringify(join(dir, "systemctl.log"))}
`,
      { mode: 0o755 },
    );
    return dir;
  }

  async function converge(dir: string, lines: Record<string, string>) {
    const keys = Object.keys(lines).join(" ");
    const envLines = Object.entries(lines)
      .map(([k, v]) => `${k}=${v}`)
      .join("\n");
    const result = await bash(
      `set -euo pipefail
export PATH=${JSON.stringify(join(dir, "bin"))}:$PATH
SECRET_KEYS=${JSON.stringify(keys)}
SECRET_ENV_LINES=${JSON.stringify(envLines)}
CRED_DIR=${JSON.stringify(join(dir, "credentials"))}
DROPIN_DIR=${JSON.stringify(join(dir, "unit.d"))}
DROPIN="$DROPIN_DIR/deploy-secrets.conf"
${PUT_HELPER_SH}
${SECRET_CREDENTIALS_SH}`,
      { cwd: dir },
    );
    const read = (name: string) =>
      existsSync(join(dir, name)) ? readFileSync(join(dir, name), "utf8") : "";
    return {
      ...result,
      argv: read("argv.log"),
      reloads: read("systemctl.log").split("\n").filter(Boolean).length,
      dropIn: read("unit.d/deploy-secrets.conf"),
    };
  }

  test("a fresh host gets one encrypted credential per key and its drop-in", async () => {
    const dir = sandbox();
    const r = await converge(dir, { RESEND_API_KEY: "re_secret_1" });
    expect(r.stderr).toBe("");
    expect(r.code).toBe(0);
    expect(
      readFileSync(join(dir, "credentials/RESEND_API_KEY.cred"), "utf8"),
    ).toStartWith("ENC:RESEND_API_KEY:re_secret_1:");
    expect(statSync(join(dir, "credentials")).mode & 0o777).toBe(0o700);
    expect(r.dropIn).toContain(
      `LoadCredentialEncrypted=RESEND_API_KEY:${join(dir, "credentials")}/RESEND_API_KEY.cred`,
    );
    expect(r.reloads).toBe(1);
  });

  test("the value is never an argv — only the key is", async () => {
    const dir = sandbox();
    const r = await converge(dir, { RESEND_API_KEY: "re_secret_1" });
    expect(r.argv).toContain("--name=RESEND_API_KEY");
    expect(r.argv).not.toContain("re_secret_1");
  });

  test("an unchanged value is kept byte for byte, with no reload", async () => {
    const dir = sandbox();
    await converge(dir, { RESEND_API_KEY: "re_secret_1" });
    const cred = join(dir, "credentials/RESEND_API_KEY.cred");
    const before = readFileSync(cred, "utf8");
    const r = await converge(dir, { RESEND_API_KEY: "re_secret_1" });
    expect(r.stdout + r.stderr).toContain("[=] credential RESEND_API_KEY");
    expect(readFileSync(cred, "utf8")).toBe(before);
    expect(r.reloads).toBe(1); // still only the first run's
  });

  test("a rotated value is re-encrypted", async () => {
    const dir = sandbox();
    await converge(dir, { RESEND_API_KEY: "re_secret_1" });
    const r = await converge(dir, { RESEND_API_KEY: "re_secret_2" });
    expect(r.stdout + r.stderr).toContain(
      "[~] encrypted credential RESEND_API_KEY",
    );
    expect(
      readFileSync(join(dir, "credentials/RESEND_API_KEY.cred"), "utf8"),
    ).toStartWith("ENC:RESEND_API_KEY:re_secret_2:");
  });

  test("a key no longer required is removed with its drop-in", async () => {
    const dir = sandbox();
    await converge(dir, { RESEND_API_KEY: "re_secret_1" });
    const r = await converge(dir, {});
    expect(r.code).toBe(0);
    expect(existsSync(join(dir, "credentials/RESEND_API_KEY.cred"))).toBe(
      false,
    );
    expect(existsSync(join(dir, "unit.d/deploy-secrets.conf"))).toBe(false);
    expect(r.reloads).toBe(2);
  });

  test("no secrets and no systemd-creds: nothing to do, nothing required", async () => {
    const dir = sandbox();
    rmSync(join(dir, "bin/systemd-creds"));
    const r = await converge(dir, {});
    expect(r.code).toBe(0);
    expect(r.reloads).toBe(0);
  });

  test("a secret but no systemd-creds fails before writing anything", async () => {
    const dir = sandbox();
    rmSync(join(dir, "bin/systemd-creds"));
    const r = await converge(dir, { RESEND_API_KEY: "re_secret_1" });
    expect(r.code).not.toBe(0);
    expect(r.stderr).toContain("systemd-creds is missing");
    expect(existsSync(join(dir, "credentials"))).toBe(false);
  });
});

/**
 * The restart gate, run for real against stubbed `systemctl` and `stat` and a
 * fake `/proc/stat`. The stubs return fixed numbers rather than reflecting a
 * host, because what is under test is the decision — which of the four states
 * ends in a `systemctl restart` — not GNU stat's flag spelling, which `bash -n`
 * and the live host cover.
 */
describe("the restart gate", () => {
  const BTIME = 1_000_000;
  const MONO_60S = 60_000_000; // µs since boot ⇒ the unit started at BTIME + 60

  let caseIndex = 0;
  async function gate(opts: {
    active?: boolean;
    /** `ExecMainStartTimestampMonotonic`, in µs. Empty string = never started. */
    mono?: string;
    envMtime: number;
    unitMtime: number;
    /** The credentials dir's mtime; omitted = no credentials on this host. */
    credMtime?: number;
  }): Promise<{ restarted: boolean; log: string }> {
    const dir = join(tmp, `gate-${caseIndex++}`);
    const bin = join(dir, "bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(
      join(dir, "proc-stat"),
      `cpu 1 2 3\nbtime ${BTIME}\nprocesses 9\n`,
    );

    if (opts.credMtime !== undefined) mkdirSync(join(dir, "credentials"));
    const restartMarker = join(dir, "restarted");
    writeFileSync(
      join(bin, "systemctl"),
      `#!/bin/bash
case "$1" in
  is-active) exit ${opts.active === false ? 1 : 0} ;;
  show) printf '%s\\n' ${JSON.stringify(opts.mono ?? String(MONO_60S))} ;;
  restart) : > ${JSON.stringify(restartMarker)} ;;
esac
exit 0
`,
      { mode: 0o755 },
    );
    writeFileSync(
      join(bin, "stat"),
      `#!/bin/bash
# The gate calls \`stat -c %Y <path>\`; answer per file, deterministically.
case "\${3}" in
  *env) echo ${opts.envMtime} ;;
  *unit) echo ${opts.unitMtime} ;;
  *credentials) echo ${opts.credMtime ?? 0} ;;
  *) echo 0 ;;
esac
`,
      { mode: 0o755 },
    );

    const result = await bash(
      `set -euo pipefail
export PATH=${JSON.stringify(bin)}:$PATH
export PROC_STAT=${JSON.stringify(join(dir, "proc-stat"))}
ENV_FILE=${JSON.stringify(join(dir, "env"))}
UNIT_PATH=${JSON.stringify(join(dir, "unit"))}
CRED_DIR=${JSON.stringify(join(dir, "credentials"))}
DROPIN_DIR=${JSON.stringify(join(dir, "unit.d"))}
UNIT=equin@website.service
${RESTART_GATE_SH}`,
      { cwd: dir },
    );
    expect(result.stderr).toBe("");
    expect(result.code).toBe(0);
    return { restarted: existsSync(restartMarker), log: result.stdout.trim() };
  }

  test("nothing shipped yet: the unit is enabled but not running", async () => {
    const r = await gate({
      active: false,
      envMtime: 1_000_100,
      unitMtime: 1_000_100,
    });
    expect(r.restarted).toBe(false);
    expect(r.log).toContain("nothing shipped yet");
  });

  test("unchanged host: the process is newer than its config", async () => {
    const r = await gate({ envMtime: BTIME + 50, unitMtime: BTIME + 50 });
    expect(r.restarted).toBe(false);
    expect(r.log).toContain("is current with");
  });

  test("a newer env restarts", async () => {
    const r = await gate({ envMtime: BTIME + 100, unitMtime: BTIME + 50 });
    expect(r.restarted).toBe(true);
    expect(r.log).toContain("configuration is newer than the running process");
  });

  test("a newer unit template restarts too — daemon-reload alone would not", async () => {
    const r = await gate({ envMtime: BTIME + 50, unitMtime: BTIME + 100 });
    expect(r.restarted).toBe(true);
  });

  test("a credential added, rotated or removed restarts — the dir's mtime moves", async () => {
    const r = await gate({
      envMtime: BTIME + 50,
      unitMtime: BTIME + 50,
      credMtime: BTIME + 100,
    });
    expect(r.restarted).toBe(true);
  });

  test("an older credentials dir alone does not restart", async () => {
    const r = await gate({
      envMtime: BTIME + 50,
      unitMtime: BTIME + 50,
      credMtime: BTIME + 40,
    });
    expect(r.restarted).toBe(false);
  });

  test("same second as the restart counts as current, not as drift", async () => {
    // Otherwise every run would restart any install whose write and restart
    // landed within one second of each other.
    const r = await gate({ envMtime: BTIME + 60, unitMtime: BTIME + 60 });
    expect(r.restarted).toBe(false);
  });

  test("an unreadable start time restarts rather than assuming current", async () => {
    const r = await gate({
      mono: "",
      envMtime: BTIME + 50,
      unitMtime: BTIME + 50,
    });
    expect(r.restarted).toBe(true);
  });
});

describe("put", () => {
  /** `put <target> <mode> -` after staging `content` where `staged` says. */
  async function put(name: string, content: string, mode = "644") {
    const target = join(tmp, name);
    const contentFile = join(tmp, `${name}.content`);
    writeFileSync(contentFile, content);
    return await bash(
      `set -euo pipefail\n${PUT_HELPER_SH}\ncat ${JSON.stringify(contentFile)} > "$(staged ${JSON.stringify(target)})"\nif put ${JSON.stringify(target)} ${mode} -; then echo CHANGED; else echo SAME; fi`,
    );
  }

  test("a missing target counts as changed, and the file lands", async () => {
    const result = await put("fresh", "hello\n");
    expect(result.code).toBe(0);
    expect(result.stdout.trim()).toBe("CHANGED");
    expect(readFileSync(join(tmp, "fresh"), "utf8")).toBe("hello\n");
  });

  test("an identical rewrite reports SAME and leaves the mtime untouched", async () => {
    await put("stable", "same bytes\n");
    const before = statSync(join(tmp, "stable")).mtimeMs;
    // A same-second rewrite would be indistinguishable at 1s granularity, which
    // is exactly the resolution the restart gate compares at.
    await Bun.sleep(1100);
    const result = await put("stable", "same bytes\n");

    expect(result.stdout.trim()).toBe("SAME");
    expect(statSync(join(tmp, "stable")).mtimeMs).toBe(before);
    // The staging file is not left behind for the next run to trip over.
    expect(() => statSync(join(tmp, "stable.new"))).toThrow();
  });

  test("an identical rewrite leaves the target's DIRECTORY mtime untouched too", async () => {
    // The restart gate reads directory mtimes (credentials, drop-in): a staging
    // file created and removed beside the target used to move its dir on every
    // converge, restarting the site each time.
    const dir = join(tmp, "watched");
    mkdirSync(dir);
    await put("watched/unit.conf", "same bytes\n");
    const before = statSync(dir).mtimeMs;
    await Bun.sleep(1100);
    const result = await put("watched/unit.conf", "same bytes\n");

    expect(result.stdout.trim()).toBe("SAME");
    expect(statSync(dir).mtimeMs).toBe(before);
  });

  test("differing content reports CHANGED and replaces the target", async () => {
    await put("drifting", "v1\n");
    const before = statSync(join(tmp, "drifting")).mtimeMs;
    await Bun.sleep(1100);
    const result = await put("drifting", "v2\n");

    expect(result.stdout.trim()).toBe("CHANGED");
    expect(readFileSync(join(tmp, "drifting"), "utf8")).toBe("v2\n");
    expect(statSync(join(tmp, "drifting")).mtimeMs).toBeGreaterThan(before);
  });

  test("a drifted mode is repaired on the unchanged path", async () => {
    await put("moded", "content\n", "600");
    chmodSync(join(tmp, "moded"), 0o777);
    const result = await put("moded", "content\n", "600");

    expect(result.stdout.trim()).toBe("SAME");
    expect(statSync(join(tmp, "moded")).mode & 0o777).toBe(0o600);
  });
});

describe("deployKeyForwardingRetireSh (step 15)", () => {
  const KEY =
    "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeKeyForTests equin-deploy-srv-1";
  const OTHER = 'command="/x" ssh-ed25519 AAAAOther other@host';

  /** Run the step against a home holding `keys`; getent and GNU stat are shimmed. */
  async function retire(keys: string | null, key: string | null = KEY) {
    const dir = mkdtempSync(join(tmp, "deploy-key-"));
    mkdirSync(join(dir, ".ssh"));
    const file = join(dir, ".ssh", "authorized_keys");
    // latin1: one byte per char, so a test can hold bytes that are not UTF-8.
    if (keys !== null) writeFileSync(file, keys, "latin1");
    const result = await bash(
      `set -euo pipefail
getent() { printf 'root:x:0:0::%s:/bin/sh\\n' ${JSON.stringify(dir)}; }
stat() { printf '%s:%s\\n' "$(id -un)" "$(id -gn)"; }
${PUT_HELPER_SH}
${deployKeyForwardingRetireSh({ sshUser: "root", deployPublicKey: key })}`,
      { cwd: dir },
    );
    return {
      ...result,
      after: existsSync(file) ? readFileSync(file, "latin1") : null,
    };
  }

  test("drops exactly the old grant, in place, every other byte kept", async () => {
    const r = await retire(
      `${OTHER}\n\n${LEGACY_DEPLOY_KEY_OPTIONS} ${KEY}\nssh-rsa AAAAX tail@host\n`,
    );
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("forwarding grant removed");
    expect(r.after).toBe(
      `${OTHER}\n\n${DEPLOY_KEY_OPTIONS} ${KEY}\nssh-rsa AAAAX tail@host\n`,
    );
  });

  test("a file with no final newline, or a line that is not UTF-8, keeps it", async () => {
    const r = await retire(
      `${LEGACY_DEPLOY_KEY_OPTIONS} ${KEY}\nssh-rsa AAAAX caf\xe9@host`,
    );
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("forwarding grant removed");
    expect(r.after).toBe(
      `${DEPLOY_KEY_OPTIONS} ${KEY}\nssh-rsa AAAAX caf\xe9@host\n`,
    );
  });

  test("another forwarding line of the same key is named after the rewrite", async () => {
    const r = await retire(
      `restrict,port-forwarding ${KEY}\n${LEGACY_DEPLOY_KEY_OPTIONS} ${KEY}\n`,
    );
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("forwarding grant removed");
    expect(r.stderr).toContain("still allows port forwarding");
  });

  test("the old and the new line both present: left untouched, said", async () => {
    const both = `${LEGACY_DEPLOY_KEY_OPTIONS} ${KEY}\n${DEPLOY_KEY_OPTIONS} ${KEY}\n`;
    const r = await retire(both);
    expect(r.code).toBe(0);
    expect(r.stderr).toContain("left untouched");
    expect(r.after).toBe(both);
  });

  test("a second run changes nothing", async () => {
    const r = await retire(`${OTHER}\n${DEPLOY_KEY_OPTIONS} ${KEY}\n`);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("[=] deploy key: no forwarding grant");
    expect(r.after).toBe(`${OTHER}\n${DEPLOY_KEY_OPTIONS} ${KEY}\n`);
  });

  test("a line in another form is left alone and named", async () => {
    const odd = `restrict,port-forwarding ${KEY}\n`;
    const r = await retire(odd);
    expect(r.code).toBe(0);
    expect(r.stderr).toContain("[warn] deploy key");
    expect(r.after).toBe(odd);
  });

  test("another key's grant is not this step's", async () => {
    const other = `${LEGACY_DEPLOY_KEY_OPTIONS} ssh-ed25519 AAAAOther equin-deploy-srv-2\n`;
    const r = await retire(other);
    expect(r.code).toBe(0);
    expect(r.after).toBe(other);
  });

  test("no file, or no plain key on record, changes nothing", async () => {
    expect((await retire(null)).after).toBeNull();
    const r = await retire(`${LEGACY_DEPLOY_KEY_OPTIONS} ${KEY}\n`, null);
    expect(r.stdout).toContain("no plain public key recorded");
    expect(r.after).toBe(`${LEGACY_DEPLOY_KEY_OPTIONS} ${KEY}\n`);
  });
});
