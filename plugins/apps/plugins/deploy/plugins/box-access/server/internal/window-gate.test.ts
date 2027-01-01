/**
 * The box's window verifier, run for real: `window-gate` (python3 + the
 * openssl CLI) against statements signed by a P-256 key made here the way a
 * passkey signs (authenticatorData ‖ sha256(clientDataJSON)), in a scratch
 * state dir. Approved, then tampered, replayed, expired, mis-scoped and
 * unverified windows, each refused by the gate itself.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  mkdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  canonicalJson,
  grantStatement,
  statementTime,
  type ApproversChangeStatement,
} from "@plugins/auth/plugins/privileged-access/core";
import { REPO_ROOT } from "@plugins/infra/plugins/paths/plugins/repo-root/core";
import { spawnCaptured } from "@plugins/infra/plugins/spawn/core";
import { uvEnv } from "@plugins/infra/plugins/deps/plugins/python/deps";
import {
  encodeApproversChange,
  encodeWindowRequest,
  siteAccount,
  type WindowAuth,
} from "../../core";
import { windowGateScript } from "../../core/internal/window-gate";
import { boxWindow } from "./windows";
import {
  boxApproversConvergeSh,
  boxApproversFile,
  MUST_REFUSE_SH,
  siteSqlScript,
  windowAccessConvergeSh,
  windowSelfTestSh,
  windowShellScript,
} from "../../core/internal/window-scripts";
import { LEGACY_IDS } from "@plugins/framework/plugins/product-name/core";

const SERVER = "srv-1784718612584-q17b8x";
const CONV = "conv-1796000000-aaaaaa";
const GRANT = "pgr-1796000000-cccccc";
const TASK = "task-1796000000-bbbbbb";
const ORIGIN = "http://equin.localhost:8700";
const RP_ID = "equin.localhost";
const NOW = Date.parse("2026-12-08T10:00:00Z");

let dir: string;
let gatePath: string;
/** A uv-managed interpreter (the box runs its own python3; this machine's is never used). */
let python: string;

/** `uv python <args>`, from the repo root (its mise config picks uv), managed Pythons only. */
async function uvPython(args: string[]) {
  return spawnCaptured(["uv", "python", ...args], {
    cwd: REPO_ROOT,
    env: await uvEnv(),
    timeoutMs: 10 * 60_000,
  });
}

async function managedPython(): Promise<string> {
  let found = await uvPython(["find", "--no-project"]);
  if (found.exitCode !== 0) {
    const install = await uvPython(["install", "--no-bin"]);
    if (install.exitCode !== 0)
      throw new Error(`uv python install failed: ${install.stderr.trim()}`);
    found = await uvPython(["find", "--no-project"]);
  }
  if (found.exitCode !== 0)
    throw new Error(`uv python find failed: ${found.stderr.trim()}`);
  return found.stdout.trim();
}
let primary: CryptoKeyPair;
let recovery: CryptoKeyPair;
/** The approvers file every test starts from: one primary, one recovery. */
let baseApprovers: string;

const b64url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
const utf8 = (t: string) => new TextEncoder().encode(t);
const sha256 = async (b: Uint8Array) =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", Uint8Array.from(b)));

/** WebCrypto's raw r ‖ s as the DER a passkey returns. */
function rawToDer(raw: Uint8Array): Uint8Array {
  const int = (x: Uint8Array) => {
    let i = 0;
    while (i < x.length - 1 && x[i] === 0) i++;
    let v = x.subarray(i);
    if ((v[0] ?? 0) & 0x80) v = Uint8Array.from([0, ...v]);
    return [0x02, v.length, ...v];
  };
  const body = [...int(raw.subarray(0, 32)), ...int(raw.subarray(32))];
  return Uint8Array.from([0x30, body.length, ...body]);
}

async function spki(key: CryptoKey): Promise<string> {
  return b64url(new Uint8Array(await crypto.subtle.exportKey("spki", key)));
}

/** What box.window declares it signs about a scope (declared: it is a signed permission). */
const signedScopeOf: NonNullable<typeof boxWindow.signedScope> = (
  scope,
  asker,
) => {
  if (boxWindow.signedScope === undefined)
    throw new Error("box.window declares no signedScope");
  return boxWindow.signedScope(scope, asker);
};

/** A signed window, as the browser's passkey would make it; `over` bends one part. */
async function signed(
  over: {
    tier?: 2 | 3;
    server?: string;
    /** null: a window on the server itself (tier 3), its scope without a site key. */
    site?: string | null;
    /** Sign the statement with its scope's site key removed, whatever the tier (main never builds a tier-2 one so). */
    dropSite?: boolean;
    conv?: string;
    minutes?: number;
    issuedAt?: number;
    key?: CryptoKeyPair;
    credentialId?: string;
    flags?: number;
    tamper?: (statement: string) => string;
  } = {},
): Promise<string> {
  // As main builds it: the envelope every permission signs, over what
  // box.window declares it signs about its scope.
  const site = over.site === undefined ? "website" : over.site;
  const built = grantStatement(
    {
      permission: boxWindow.id,
      id: GRANT,
      conversationId: over.conv ?? CONV,
      taskId: TASK,
      reason: "restart the site after a stuck migration",
      minutes: over.minutes ?? 60,
      uses: "window",
      signedScope: signedScopeOf(
        {
          server: over.server ?? SERVER,
          ...(site === null ? {} : { site }),
          tier: over.tier ?? 2,
        },
        { conversationId: over.conv ?? CONV, taskId: TASK },
      ),
    },
    new Date(over.issuedAt ?? NOW),
    { origin: ORIGIN, rpId: RP_ID },
  );
  const { site: _site, ...siteless } = built.scope;
  const statement = canonicalJson(
    over.dropSite ? { ...built, scope: siteless } : built,
  );
  return encodeWindowRequest({
    conversationId: CONV,
    grantId: GRANT,
    command: "systemctl status equin@website",
    auth: await assert(statement, {
      key: over.key ?? primary,
      credentialId: over.credentialId ?? "cred-primary",
      flags: over.flags,
      tamper: over.tamper,
    }),
  });
}

/** A passkey's assertion of `statement`, as the browser returns it. */
async function assert(
  statement: string,
  opts: {
    key: CryptoKeyPair;
    credentialId: string;
    flags?: number;
    tamper?: (statement: string) => string;
  },
): Promise<WindowAuth> {
  const clientDataJSON = utf8(
    JSON.stringify({
      type: "webauthn.get",
      challenge: b64url(await sha256(utf8(statement))),
      origin: ORIGIN,
      crossOrigin: false,
    }),
  );
  const authData = Uint8Array.from([
    ...(await sha256(utf8(RP_ID))),
    opts.flags ?? 0x05,
    0,
    0,
    0,
    1,
  ]);
  const toSign = Uint8Array.from([
    ...authData,
    ...(await sha256(clientDataJSON)),
  ]);
  const raw = new Uint8Array(
    await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      opts.key.privateKey,
      toSign,
    ),
  );
  return {
    statement: opts.tamper ? opts.tamper(statement) : statement,
    credentialId: opts.credentialId,
    clientDataJSON: b64url(clientDataJSON),
    authenticatorData: b64url(authData),
    signature: b64url(rawToDer(raw)),
  };
}

let nonceSeq = 0;
/** A fresh approvers.change nonce, as the page mints one. */
const freshNonce = () => `nonce-${(++nonceSeq).toString(16).padStart(32, "0")}`;

/** A signed approvers.change, as main pushes it (`approvers <b64 auth>`, the gate's request line). */
async function signedChange(
  scope: ApproversChangeStatement["scope"],
  over: {
    nonce?: string;
    issuedAt?: number;
    ttlMs?: number;
    key?: CryptoKeyPair;
    credentialId?: string;
    tamper?: (statement: string) => string;
  } = {},
): Promise<string> {
  const issuedAt = over.issuedAt ?? NOW;
  const statement: ApproversChangeStatement = {
    v: 1,
    kind: "approvers.change",
    uses: "once",
    grantId: over.nonce ?? freshNonce(),
    issuedAt: statementTime(new Date(issuedAt)),
    expiresAt: statementTime(new Date(issuedAt + (over.ttlMs ?? 3_600_000))),
    origin: ORIGIN,
    rpId: RP_ID,
    reason: "add the new Mac's passkey",
    scope,
  };
  return `${encodeApproversChange(
    await assert(canonicalJson(statement), {
      key: over.key ?? recovery,
      credentialId: over.credentialId ?? "cred-recovery",
      tamper: over.tamper,
    }),
  )}\n`;
}

/** The gate's request line for a window-shell request (as window-shell builds it). */
function checkLine(request: string, conv = CONV): string {
  const [, , grant, cmd, auth] = request.split(" ");
  return `check ${conv} ${grant} ${auth} ${cmd}\n`;
}

/** The gate's argv: tier 2 for a site (as its account's sudo line fixes it), tier 3, or the expiry timer's. */
const T2 = ["2", "website"];
const T3 = ["3"];

async function gate(
  argv: string[],
  stdin: string,
  at: number = NOW + 60_000,
  extraEnv: Record<string, string> = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
  const proc = Bun.spawn([python, "-I", gatePath, ...argv], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      WINDOW_GATE_TEST: "1",
      WINDOW_GATE_TEST_NOW: String(Math.floor(at / 1000)),
      WINDOW_GATE_TEST_STATE: join(dir, "windows"),
      WINDOW_GATE_TEST_APPROVERS: join(dir, "approvers"),
      WINDOW_GATE_TEST_BOX_ID: join(dir, "box-id"),
      ...extraEnv,
    },
  });
  void proc.stdin.write(stdin);
  void proc.stdin.end();
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { code, stdout, stderr };
}

function resetState(): void {
  rmSync(join(dir, "windows"), { recursive: true, force: true });
}

beforeAll(async () => {
  python = await managedPython();
  dir = mkdtempSync(join(tmpdir(), "window-gate-test-"));
  gatePath = join(dir, "window-gate");
  writeFileSync(gatePath, windowGateScript());
  writeFileSync(join(dir, "box-id"), `${SERVER}\n`);
  const gen = () =>
    crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
      "sign",
      "verify",
    ]);
  primary = await gen();
  recovery = await gen();
  baseApprovers = boxApproversFile([
      {
        role: "primary",
        rpId: RP_ID,
        credentialId: "cred-primary",
        publicKey: await spki(primary.publicKey),
        label: "This Mac (Touch ID)",
      },
      {
        role: "recovery",
        rpId: RP_ID,
        credentialId: "cred-recovery",
        publicKey: await spki(recovery.publicKey),
        label: "Proton Pass",
      },
  ]);
  writeFileSync(join(dir, "approvers"), baseApprovers);
  mkdirSync(join(dir, "windows"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** A fake /proc: each process its stat (ppid, start time), status (uid) and cmdline. */
function fakeProc(
  procs: {
    pid: number;
    ppid: number;
    uid: number;
    argv: string[];
    start: number;
  }[],
): string {
  const root = join(dir, `proc-${procs[0]!.pid}`);
  mkdirSync(join(root, "sys/kernel/random"), { recursive: true });
  writeFileSync(join(root, "sys/kernel/random/boot_id"), "boot-1\n");
  for (const p of procs) {
    const d = join(root, String(p.pid));
    mkdirSync(d);
    const rest = [
      "S",
      p.ppid,
      ...Array.from({ length: 17 }, () => 0),
      p.start,
      0,
    ];
    writeFileSync(join(d, "stat"), `${p.pid} (x) y) ${rest.join(" ")}\n`);
    writeFileSync(join(d, "status"), `Name:\tx\nUid:\t${p.uid}\t0\t0\t0\n`);
    writeFileSync(join(d, "cmdline"), `${p.argv.join("\0")}\0`);
  }
  return root;
}

describe("window-gate's run id", () => {
  const WIN = [
    "/bin/bash",
    "--noprofile",
    "--norc",
    "/usr/local/lib/equin/window-shell",
  ];
  test("is window-shell's own pid, the outermost of the subshells that call the gate, of this tier's account", async () => {
    resetState();
    const proc = fakeProc([
      {
        pid: 100,
        ppid: 1,
        uid: 0,
        argv: ["sshd: equin-site-website"],
        start: 1,
      },
      {
        pid: 101,
        ppid: 100,
        uid: 980,
        argv: [...WIN, "2", "website"],
        start: 50,
      },
      // `answer="$(… | gate)"`: two forks of window-shell, same cmdline and uid.
      {
        pid: 102,
        ppid: 101,
        uid: 980,
        argv: [...WIN, "2", "website"],
        start: 51,
      },
      {
        pid: 103,
        ppid: 102,
        uid: 980,
        argv: [...WIN, "2", "website"],
        start: 52,
      },
      { pid: 104, ppid: 103, uid: 0, argv: ["sudo", "-n"], start: 53 },
    ]);
    const env = { WINDOW_GATE_TEST_PROC: proc, WINDOW_GATE_TEST_PPID: "104" };
    const req = await signed();
    const ok = await gate(T2, checkLine(req), undefined, {
      ...env,
      WINDOW_GATE_TEST_SITE_UID: "980",
    });
    expect(ok.code).toBe(0);
    expect(ok.stderr).toContain("[run=boot-1-101-50]");
    // Another site's account (or none) is not this request's window-shell.
    resetState();
    const other = await gate(T2, checkLine(req), undefined, {
      ...env,
      WINDOW_GATE_TEST_SITE_UID: "981",
    });
    expect(other.stderr).toContain("[run=none]");
  });
});

describe("window-gate", () => {
  test("an approved window opens, runs again, then closes for good", async () => {
    resetState();
    const req = await signed();
    const first = await gate(T2, checkLine(req));
    // The expiry, then the sha256 of the command it journaled (window-shell
    // runs only a command whose own hash matches).
    const sha = new Bun.CryptoHasher("sha256")
      .update("systemctl status equin@website")
      .digest("hex");
    expect(first).toMatchObject({
      code: 0,
      stdout: `ok 2026-12-08T11:00:00Z ${sha}\n`,
    });
    expect(first.stderr).toContain(`window ${GRANT} opened`);
    expect((await gate(T2, checkLine(req))).code).toBe(0);
    const closed = await gate(T2, `close ${GRANT}\n`);
    expect(closed.code).toBe(0);
    // Its site's account's sessions end with its last window.
    expect(closed.stderr).toContain("would end equin-site-website's sessions");
    const replay = await gate(T2, checkLine(req));
    expect(replay.code).toBe(3);
    expect(replay.stderr).toContain("no-window: the window");
    expect(replay.stderr).toContain("is closed");
  });

  test("a window closed before its first use never opens (the grant id is a nonce)", async () => {
    resetState();
    expect((await gate(T3, `close ${GRANT}\n`)).code).toBe(0);
    const out = await gate(T2, checkLine(await signed()));
    expect(out.code).toBe(3);
    expect(out.stderr).toContain("is closed");
  });

  test("the expiry timer's call closes it", async () => {
    resetState();
    const req = await signed();
    expect((await gate(T2, checkLine(req))).code).toBe(0);
    expect((await gate(["expire", GRANT], "")).code).toBe(0);
    expect((await gate(T2, checkLine(req))).stderr).toContain(
      "closed (expired)",
    );
  });

  test("a tier-2 window is its site's alone: another site's account cannot use it", async () => {
    resetState();
    const req = await signed();
    const out = await gate(["2", "blog"], checkLine(req));
    expect(out.code).toBe(3);
    expect(out.stderr).toContain("opens a window on website, not blog");
    // Nor once it is open on its own site.
    expect((await gate(T2, checkLine(req))).code).toBe(0);
    expect((await gate(["2", "blog"], checkLine(req))).code).toBe(3);
  });

  test("a site's account closes only its own site's open window", async () => {
    resetState();
    // Not a grant before its first use (that would burn another site's nonce).
    expect((await gate(["2", "blog"], `close ${GRANT}\n`)).code).toBe(3);
    const req = await signed();
    expect((await gate(T2, checkLine(req))).code).toBe(0);
    const other = await gate(["2", "blog"], `close ${GRANT}\n`);
    expect(other.code).toBe(3);
    expect(other.stderr).toContain("not an open tier-2 window of blog");
    expect((await gate(T2, checkLine(req))).code).toBe(0);
    expect((await gate(T2, `close ${GRANT}\n`)).code).toBe(0);
    expect((await gate(T2, checkLine(req))).stderr).toContain("is closed");
  });

  test("a tier-3 window names its site; root needs no site argument", async () => {
    resetState();
    const req = await signed({ tier: 3 });
    const out = await gate(T3, checkLine(req));
    expect(out.code).toBe(0);
    expect(out.stderr).toContain("tier 3 on website");
    const closed = await gate(T3, `close ${GRANT}\n`);
    expect(closed.stderr).not.toContain("would end");
  });

  test("a tier-3 window on a server with no site opens, runs and closes; its site is recorded as -", async () => {
    resetState();
    const req = await signed({ tier: 3, site: null });
    const first = await gate(T3, checkLine(req));
    expect(first.code).toBe(0);
    expect(first.stdout).toStartWith("ok 2026-12-08T11:00:00Z ");
    expect(first.stderr).toContain(
      `window ${GRANT} opened: tier 3 on this server for ${CONV}`,
    );
    expect(
      readFileSync(join(dir, "windows", GRANT), "utf8")
        .trim()
        .split(" "),
    ).toEqual(["open", String(NOW / 1000 + 3600), "3", CONV, "-"]);
    // Runs again under the same record, then closes for good.
    const again = await gate(T3, checkLine(req));
    expect(again.code).toBe(0);
    expect(again.stderr).toContain(`tier 3 - ${GRANT} ${CONV}: `);
    expect(again.stderr).not.toContain("opened");
    const closed = await gate(T3, `close ${GRANT}\n`);
    expect(closed.code).toBe(0);
    expect(closed.stderr).toContain(`window ${GRANT} closed`);
    expect(closed.stderr).not.toContain("would end");
    const replay = await gate(T3, checkLine(req));
    expect(replay.code).toBe(3);
    expect(replay.stderr).toContain("is closed");
  });

  test("a siteless window is tier 3's alone: tier 2 still needs its site", async () => {
    resetState();
    // A tier-3 statement with no site, sent through a site's tier-2 account.
    const root = await gate(
      T2,
      checkLine(await signed({ tier: 3, site: null })),
    );
    expect(root.code).toBe(3);
    expect(root.stderr).toContain("opens tier 3, not 2");
    // A (validly signed) tier-2 statement naming no site.
    const noSite = await gate(T2, checkLine(await signed({ dropSite: true })));
    expect(noSite.code).toBe(3);
    expect(noSite.stderr).toContain(
      "no-window: the statement names no site: a tier-2 window is one site's",
    );
    // A site that is no slug is still refused at tier 3 ("-" included).
    for (const bad of ['"site":"-"', '"site":""', '"site":null']) {
      const out = await gate(
        T3,
        checkLine(
          await signed({
            tier: 3,
            tamper: (st) => st.replace('"site":"website"', bad),
          }),
        ),
      );
      expect(out.code).toBe(3);
      expect(out.stderr).toContain("the statement names no site");
    }
    expect(existsSync(join(dir, "windows", GRANT))).toBe(false);
    // A window opened with no site is not the same window as one about a site.
    const bare = await signed({ tier: 3, site: null });
    expect((await gate(T3, checkLine(bare))).code).toBe(0);
    const other = await gate(T3, checkLine(await signed({ tier: 3 })));
    expect(other.code).toBe(3);
    expect(other.stderr).toContain(
      "was opened for another tier, site or conversation",
    );
  });

  test("refuses a call it was not built for", async () => {
    for (const argv of [
      ["2"],
      ["3", "website"],
      ["2", "Bad_Site"],
      ["expire"],
    ]) {
      expect((await gate(argv, "")).code).toBe(4);
    }
  });

  const refusals: [string, () => Promise<string>, string, string[], number?][] =
    [
      [
        "a tampered statement",
        () =>
          signed({ tamper: (s) => s.replace("stuck", "fine") }).then((r) =>
            checkLine(r),
          ),
        "signed another statement",
        T2,
      ],
      [
        "another tier",
        async () => checkLine(await signed({ tier: 3 })),
        "opens tier 3, not 2",
        T2,
      ],
      [
        "another server",
        async () => checkLine(await signed({ server: "srv-other" })),
        "another server",
        T2,
      ],
      [
        "another conversation",
        async () => checkLine(await signed(), "conv-1796000000-zzzzzz"),
        "another conversation",
        T2,
      ],
      [
        "an expired window",
        async () => checkLine(await signed()),
        "ran out",
        T2,
        NOW + 61 * 60_000,
      ],
      [
        "a window from the future",
        async () => checkLine(await signed({ issuedAt: NOW + 3_600_000 })),
        "issued in the future",
        T2,
      ],
      [
        "a window over 12 h",
        async () => checkLine(await signed({ minutes: 13 * 60 })),
        "longer than 12 h",
        T2,
      ],
      [
        "a recovery passkey",
        async () =>
          checkLine(
            await signed({ key: recovery, credentialId: "cred-recovery" }),
          ),
        "recovery passkey",
        T2,
      ],
      [
        "an unknown passkey",
        async () => checkLine(await signed({ credentialId: "cred-nobody" })),
        "not one of this box's approvers",
        T2,
      ],
      [
        "a signature by another key",
        async () => checkLine(await signed({ key: recovery })),
        "signature does not verify",
        T2,
      ],
      [
        "no user verification",
        async () => checkLine(await signed({ flags: 0x01 })),
        "UP and UV",
        T2,
      ],
      ["garbage", async () => "check - - - -\n", "not a window request", T2],
      [
        "a command in a second base64 spelling",
        async () => checkLine(await signed()).replace(/ (\S+)\n$/, " $1=\n"),
        "base64",
        T2,
      ],
    ];
  for (const [what, line, reason, argv, at] of refusals) {
    test(`refuses ${what}`, async () => {
      resetState();
      const out = await gate(argv, await line(), at);
      expect(out.stdout).toBe("");
      expect(out.code).toBe(3);
      expect(out.stderr).toContain(reason);
    });
  }
});

describe("window-gate: approver changes", () => {
  const approvers = () => readFileSync(join(dir, "approvers"), "utf8");
  const reset = () => {
    resetState();
    writeFileSync(join(dir, "approvers"), baseApprovers);
  };
  let fresh: CryptoKeyPair;
  beforeAll(async () => {
    fresh = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"],
    );
  });
  const addFresh = async (): Promise<ApproversChangeStatement["scope"]> => ({
    add: {
      credentialId: "cred-new",
      publicKey: await spki(fresh.publicKey),
      role: "primary",
    },
  });

  test("a recovery passkey adds a primary; the new passkey then opens a window; a replay changes nothing", async () => {
    reset();
    const nonce = freshNonce();
    const line = await signedChange(await addFresh(), { nonce });
    const out = await gate(T3, line);
    expect(out).toMatchObject({ code: 0, stdout: `ok applied ${nonce}\n` });
    expect(out.stderr).toContain(`approvers change ${nonce} applied`);
    expect(approvers()).toContain(
      `primary ${RP_ID} cred-new ${await spki(fresh.publicKey)} added on the box by ${nonce}\n`,
    );
    // The comment lines and the old passkeys are kept.
    expect(approvers()).toContain("# GENERATED");
    expect(approvers()).toContain("cred-primary");
    const window = await gate(
      T3,
      checkLine(
        await signed({ tier: 3, key: fresh, credentialId: "cred-new" }),
      ),
    );
    expect(window.code).toBe(0);
    const before = approvers();
    const replay = await gate(T3, line);
    expect(replay).toMatchObject({ code: 0, stdout: `ok already ${nonce}\n` });
    expect(approvers()).toBe(before);
  });

  test("a primary removes a passkey; removing one the box lacks is a no-op", async () => {
    reset();
    const out = await gate(
      T3,
      await signedChange(
        { remove: "cred-recovery" },
        { key: primary, credentialId: "cred-primary" },
      ),
    );
    expect(out.code).toBe(0);
    expect(approvers()).not.toContain("cred-recovery");
    const absent = await gate(
      T3,
      await signedChange(
        { remove: "cred-nobody" },
        { key: primary, credentialId: "cred-primary" },
      ),
    );
    expect(absent.code).toBe(0);
    expect(absent.stdout).toStartWith("ok applied ");
  });

  test("after converge wrote a later state, an earlier change is not taken again", async () => {
    reset();
    mkdirSync(join(dir, "windows"), { recursive: true });
    // C1 added a passkey, C2 removed it: both applied on main, and the box
    // got the result from converge's file (C2 never pushed to it).
    const c1 = freshNonce();
    const c2 = freshNonce();
    const add = await signedChange(await addFresh(), { nonce: c1 });
    const sh = boxApproversConvergeSh({
      approvers: [
        {
          role: "primary",
          rpId: RP_ID,
          credentialId: "cred-primary",
          publicKey: await spki(primary.publicKey),
          label: "This Mac (Touch ID)",
        },
      ],
      consumed: [
        { nonce: c1, issuedAt: NOW / 1000 },
        { nonce: c2, issuedAt: NOW / 1000 + 60 },
      ],
      approversPath: join(dir, "approvers"),
      stateDir: join(dir, "windows"),
    });
    // converge's helpers, and no flock(1) off Linux: the lock is the gate's.
    const run = Bun.spawn(
      [
        "bash",
        "-c",
        `set -euo pipefail\nstaged() { printf '%s.staged' "$1"; }\nput() { mv -f "$1.staged" "$1"; }\nflock() { :; }\n${sh}`,
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    const [runErr, runCode] = await Promise.all([
      new Response(run.stderr).text(),
      run.exited,
    ]);
    expect({ runCode, runErr }).toEqual({ runCode: 0, runErr: "" });
    expect(
      readFileSync(join(dir, "windows", "approvers-applied"), "utf8"),
    ).toBe(`${NOW / 1000 + 60}\n`);
    const before = approvers();
    expect(before).not.toContain("cred-new");
    // The replay of C1 changes nothing.
    const replay = await gate(T3, add);
    expect(replay).toMatchObject({ code: 0, stdout: `ok already ${c1}\n` });
    expect(approvers()).toBe(before);
    // Nor does an unseen change signed before C2.
    const older = await gate(
      T3,
      await signedChange(await addFresh(), { issuedAt: NOW + 30_000 }),
    );
    expect(older.code).toBe(3);
    expect(older.stderr).toContain("older than a change");
    expect(approvers()).toBe(before);
    // A converge never lowers the watermark.
    const again = Bun.spawn(
      [
        "bash",
        "-c",
        `set -euo pipefail\nstaged() { printf '%s.staged' "$1"; }\nput() { mv -f "$1.staged" "$1"; }\nflock() { :; }\n${boxApproversConvergeSh(
          {
            approvers: [],
            consumed: [{ nonce: c1, issuedAt: NOW / 1000 }],
            approversPath: join(dir, "approvers"),
            stateDir: join(dir, "windows"),
          },
        )}`,
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    expect(await again.exited).toBe(0);
    expect(
      readFileSync(join(dir, "windows", "approvers-applied"), "utf8"),
    ).toBe(`${NOW / 1000 + 60}\n`);
  });

  test("converge refuses a change it could not record", () => {
    expect(() =>
      boxApproversConvergeSh({
        approvers: [],
        consumed: [{ nonce: "nonce-x; rm -rf /", issuedAt: 1 }],
      }),
    ).toThrow("not nonce-<32 hex>");
    expect(() =>
      boxApproversConvergeSh({
        approvers: [],
        consumed: [{ nonce: freshNonce(), issuedAt: 1.5 }],
      }),
    ).toThrow("not epoch seconds");
  });

  const refusals: [
    string,
    () => Promise<string>,
    string,
    { argv?: string[]; at?: number; before?: () => Promise<void> }?,
  ][] = [
    [
      "a change through a site's tier-2 account",
      async () => signedChange(await addFresh()),
      "tier-3 key only",
      { argv: T2 },
    ],
    [
      "an unknown signer",
      async () =>
        signedChange(await addFresh(), {
          key: fresh,
          credentialId: "cred-nobody",
        }),
      "not one of this box's approvers",
    ],
    [
      "a tampered statement",
      async () =>
        signedChange(await addFresh(), {
          tamper: (st) => st.replace("new Mac", "old Mac"),
        }),
      "signed another statement",
    ],
    [
      "an expired change",
      async () => signedChange(await addFresh()),
      "ran out",
      { at: NOW + 61 * 60_000 },
    ],
    [
      "a change valid longer than main allows",
      async () => signedChange(await addFresh(), { ttlMs: 2 * 3_600_000 }),
      "valid longer than 60 min",
    ],
    [
      "a change older than one the box applied",
      async () => signedChange(await addFresh(), { issuedAt: NOW }),
      "older than a change this box already applied",
      {
        at: NOW + 11 * 60_000,
        before: async () => {
          const later = await gate(
            T3,
            await signedChange(
              { remove: "cred-nobody" },
              { issuedAt: NOW + 10 * 60_000 },
            ),
            NOW + 11 * 60_000,
          );
          expect(later.code).toBe(0);
        },
      },
    ],
    [
      "removing the last primary",
      async () => signedChange({ remove: "cred-primary" }),
      "no primary passkey",
    ],
    [
      "adding a passkey the box holds differently",
      async () =>
        signedChange({
          add: {
            credentialId: "cred-primary",
            publicKey: await spki(fresh.publicKey),
            role: "primary",
          },
        }),
      "already in",
    ],
    [
      "a grant id that is not a nonce",
      async () => signedChange(await addFresh(), { nonce: GRANT }),
      "not a nonce",
    ],
  ];
  for (const [what, line, reason, opts] of refusals) {
    test(`refuses ${what}`, async () => {
      reset();
      await opts?.before?.();
      const before = approvers();
      const out = await gate(opts?.argv ?? T3, await line(), opts?.at);
      expect(out.stdout).toBe("");
      expect(out.code).toBe(3);
      expect(out.stderr).toContain(reason);
      expect(approvers()).toBe(before);
    });
  }
});

async function bashSyntax(
  source: string,
): Promise<{ code: number; stderr: string }> {
  const proc = Bun.spawn(["bash", "-n"], { stdin: "pipe", stderr: "pipe" });
  void proc.stdin.write(source);
  void proc.stdin.end();
  const [stderr, code] = await Promise.all([
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { code, stderr };
}

describe("the window scripts", () => {
  const postgres = { superuser: LEGACY_IDS.pgUser, port: 5433 };
  const key = (c: string) =>
    `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeKeyForTests ${c}`;
  test("window-gate compiles as python3", async () => {
    const proc = Bun.spawn(
      [python, "-I", "-c", "import ast,sys; ast.parse(sys.stdin.read())"],
      {
        stdin: "pipe",
        stderr: "pipe",
      },
    );
    void proc.stdin.write(windowGateScript());
    void proc.stdin.end();
    expect(await proc.exited).toBe(0);
  });
  test("window-shell, site-sql, the converge step and the self-test parse as bash", async () => {
    for (const source of [
      windowShellScript(),
      siteSqlScript({ installRoot: "/srv/equin", postgres }),
      `put() { :; }\nstaged() { :; }\n${windowAccessConvergeSh({
        serverId: SERVER,
        site: "website",
        sitePublicKey: key("equin-site-srv-1"),
        rootOpPublicKey: key("equin-root-op-srv-1"),
        rootOpComment: "equin-root-op-srv-1",
        approvers: [],
        consumedApproverChanges: [],
        installRoot: "/srv/equin",
        postgres,
      })}`,
      windowSelfTestSh({
        site: "website",
        sitePublicKey: key("equin-site-srv-1"),
        rootOpPublicKey: key("equin-root-op-srv-1"),
      }),
    ]) {
      expect(await bashSyntax(source)).toEqual({ code: 0, stderr: "" });
    }
  });
  test("the self-test's probe judges a refusal under the converge script's set -euo pipefail", async () => {
    // The probe's refusal exits non-zero; under errexit that once ended the
    // whole converge, silently, at the first probe (2026-12-08).
    const judge = async (probe: string) => {
      const proc = Bun.spawn(
        [
          "bash",
          "-c",
          `set -euo pipefail\nwindow_fail=0\n${MUST_REFUSE_SH}must_refuse probe bash -c ${JSON.stringify(probe)}\necho "window_fail=$window_fail"`,
        ],
        { stdout: "pipe", stderr: "pipe" },
      );
      const [stdout, stderr, code] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);
      return { code, stdout: stdout.trim(), stderr };
    };
    expect(
      await judge(
        "echo 'no-window: this key runs a command only inside a window' >&2; exit 2",
      ),
    ).toEqual({ code: 0, stdout: "window_fail=0", stderr: "" });
    const ran = await judge("echo window-selftest-ran");
    expect([ran.code, ran.stdout]).toEqual([0, "window_fail=1"]);
    expect(ran.stderr).toContain("ran a command");
    // no-window in the output but exit 0: not a refusal.
    const zero = await judge("echo no-window");
    expect([zero.code, zero.stdout]).toEqual([0, "window_fail=1"]);
    // Refused for another reason.
    const other = await judge("echo 'window-shell: usage' >&2; exit 2");
    expect([other.code, other.stdout]).toEqual([0, "window_fail=1"]);
    expect(other.stderr).toContain("not refused for want of a window (exit 2)");
  });
  test("step 13 as generated passes on a box as designed: every probe reaches its account and site", async () => {
    // Runs the generated self-test itself, with runuser, sudo, getent and
    // window-shell stubbed: each stub answers as the real one would on a box
    // converged as designed, and fails like the real one on a wrong argument.
    // The probes once lost $SITE_USER and $C in a child shell (runuser -u "",
    // 2026-12-08, drun-1796750962-i6lise): this run fails on that.
    const dir = mkdtempSync(join(tmpdir(), "window-selftest-"));
    try {
      const bin = join(dir, "bin");
      const homes = join(dir, "homes");
      mkdirSync(bin);
      const stub = (name: string, body: string) => {
        writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`, {
          mode: 0o755,
        });
      };
      stub(
        "runuser",
        `if [ "$1" != -u ] || [ "$3" != -- ] || [ "$2" != equin-site-website ]; then
  echo "runuser: user $2 does not exist or the user entry does not contain all the required fields" >&2; exit 1
fi
export STUB_AS="$2"; shift 3; exec "$@"`,
      );
      stub(
        "sudo",
        `[ "\${STUB_AS-}" = equin-site-website ] || { echo "sudo: not the site account" >&2; exit 1; }
case "$*" in
  "-n -l /usr/local/lib/equin/window-gate 2 website") exit 0 ;;
  *) echo "sudo: a password is required" >&2; exit 1 ;;
esac`,
      );
      stub(
        "getent",
        `[ "$1" = passwd ] && printf 'svc-website:x:998:998::/srv:/bin/false\nsvc-other:x:997:997::/srv:/bin/false\n'`,
      );
      // window-shell: refuses for want of a window — only as the right
      // account, for the right site, with a request to refuse.
      stub(
        "window-shell",
        `case "\${SSH_ORIGINAL_COMMAND-}" in
  "echo window-selftest-ran" | "w1 converge-selftest pgr-selftest ${btoa("echo window-selftest-ran")} "?*) ;;
  *) echo "window-shell: not the probe's request" >&2; exit 2 ;;
esac
case "$1" in
  2) [ "\${STUB_AS-}" = "equin-site-$2" ] && [ "$2" = website ] || { echo "window-shell: tier 2 for $2 runs as equin-site-$2" >&2; exit 2; } ;;
  3) [ "$#" = 1 ] || { echo "window-shell: tier 3 runs as root, no site" >&2; exit 2; } ;;
  *) exit 2 ;;
esac
echo "no-window: this key runs a command only inside a window" >&2; exit 2`,
      );
      const opts = {
        site: "website",
        sitePublicKey: key("equin-site-srv-1"),
        rootOpPublicKey: key("equin-root-op-srv-1"),
      };
      for (const [who, tier] of [
        ["equin-site-website", "2 website"],
        ["root", "3"],
      ] as const) {
        mkdirSync(join(homes, who, ".ssh"), { recursive: true });
        writeFileSync(
          join(homes, who, ".ssh", "authorized_keys"),
          `restrict,command="/usr/local/lib/equin/window-shell ${tier}" ${tier === "3" ? opts.rootOpPublicKey : opts.sitePublicKey}\n`,
        );
      }
      // The box's absolute paths, moved into the scratch dir; each must be
      // there to move, or this test would stop testing the script.
      // window-shell: every probe's, never the key lines' (command="…").
      const shellAt = /(?<!command=")\/usr\/local\/lib\/equin\/window-shell/g;
      let sh = windowSelfTestSh(opts);
      expect(sh.match(shellAt)).toHaveLength(4);
      sh = sh.replace(shellAt, join(bin, "window-shell"));
      for (const [from, to] of [
        [
          '"/home/$SITE_USER/.ssh/authorized_keys"',
          '"$HOMES/$SITE_USER/.ssh/authorized_keys"',
        ],
        [
          " /root/.ssh/authorized_keys ",
          ' "$HOMES/root/.ssh/authorized_keys" ',
        ],
      ] as const) {
        expect(sh.includes(from)).toBe(true);
        sh = sh.replaceAll(from, to);
      }
      const run = async (vars: string) => {
        const proc = Bun.spawn(
          ["bash", "-c", `set -euo pipefail\n${vars}\n${sh}`],
          {
            stdout: "pipe",
            stderr: "pipe",
            env: { PATH: `${bin}:${process.env.PATH ?? ""}`, HOMES: homes },
          },
        );
        const [stdout, stderr, code] = await Promise.all([
          new Response(proc.stdout).text(),
          new Response(proc.stderr).text(),
          proc.exited,
        ]);
        return { code, stdout: stdout.trim(), stderr };
      };
      expect(
        await run(
          "C=website\nRUN_USER=svc-website\nSITE_USER=equin-site-website",
        ),
      ).toEqual({
        code: 0,
        stdout: "[=] tiers 2 and 3: nothing runs without a signed window",
        stderr: "",
      });
      // Without step 12's variables it stops at once, naming the one missing.
      const missing = await run("C=website\nRUN_USER=svc-website");
      expect(missing.code).not.toBe(0);
      expect(missing.stderr).toContain("SITE_USER");
      expect(missing.stdout).toBe("");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  test("each site has its own tier-2 account, within a Linux user name's 32 characters", () => {
    expect(siteAccount("website")).toBe("equin-site-website");
    expect(siteAccount("a".repeat(21))).toHaveLength(32);
    expect(() => siteAccount("a".repeat(22))).toThrow("at most 21 characters");
    expect(() => siteAccount("Web_site")).toThrow("not a composition name");
  });
  test("root's file keeps every line but the tier-3 one", () => {
    const sh = windowAccessConvergeSh({
      serverId: SERVER,
      site: "website",
      sitePublicKey: key("equin-site-srv-1"),
      rootOpPublicKey: key("equin-root-op-srv-1"),
      rootOpComment: "equin-root-op-srv-1",
      approvers: [],
      consumedApproverChanges: [],
      installRoot: "/srv/equin",
      postgres,
    });
    expect(sh).toContain(
      `'restrict,command="/usr/local/lib/equin/window-shell 3" ${key("equin-root-op-srv-1")}'`,
    );
    expect(sh).toContain(
      `'restrict,command="/usr/local/lib/equin/window-shell 2 website" ${key("equin-site-srv-1")}'`,
    );
    expect(sh).toContain("SITE_USER='equin-site-website'");
    expect(sh).toContain("grep -v -- ' equin-root-op-srv-1'");
    // Both of the gate's arguments are fixed by the account's sudo line.
    expect(sh).toContain("NOPASSWD: /usr/local/lib/equin/window-gate 2 $C");
    expect(() =>
      windowAccessConvergeSh({
        serverId: SERVER,
        site: "website",
        sitePublicKey: key("equin-site-srv-1"),
        rootOpPublicKey: key("other-comment"),
        rootOpComment: "equin-root-op-srv-1",
        approvers: [],
        consumedApproverChanges: [],
        installRoot: "/srv/equin",
        postgres,
      }),
    ).toThrow("one-token comment");
  });
});
