import { afterAll, describe, expect, it } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SshTarget } from "@plugins/infra/plugins/ssh/server";
import type { DataDir } from "@plugins/infra/plugins/paths/core";
import {
  BOX_DELIVER_SH,
  boxDataDirPaths,
  deliverArgv,
  uploadOverSsh,
  type UploadDeps,
  type UploadTarget,
} from "./upload";

const tmp = mkdtempSync(join(tmpdir(), "box-upload-test-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const STAGE = "/var/tmp/equin-upload.AbCdEf0123";

const TARGET: SshTarget = {
  host: "box.example",
  port: 22,
  user: "root",
  agent: { socketPath: "/tmp/sa/a.sock", publicKey: "ssh-ed25519 AAAA" },
  hostKey: { mode: "pinned", knownHostsLine: "box ssh-ed25519 AAAA" },
};

const DIR = { spec: { name: "x" } } as unknown as DataDir;

describe("boxDataDirPaths", () => {
  it("joins the install's data root with the dir's place under any root", () => {
    expect(
      boxDataDirPaths("website", "cache/site-feeds-staging", "a1.mp4"),
    ).toEqual({
      dir: "/srv/equin/website/data/cache/site-feeds-staging",
      file: "/srv/equin/website/data/cache/site-feeds-staging/a1.mp4",
      runUser: "svc-website",
    });
  });

  it("refuses a name or a relative path the remote shell would read", () => {
    for (const name of ["a b", "../x", "a;b", "$(id)", ".hidden", ""]) {
      expect(() => boxDataDirPaths("website", "cache/x", name)).toThrow();
    }
    expect(() => boxDataDirPaths("website", "../etc", "f")).toThrow();
    expect(() => boxDataDirPaths("website", "cache/a b", "f")).toThrow();
  });
});

/**
 * Root writes nothing in the run user's data dir: the delivery runs every
 * write there through \`runuser -u <run user>\` (stubbed here — this host is
 * not root — to record who it ran as, then run the command), and root itself
 * only reads the staged file and removes its own stage.
 */
describe("BOX_DELIVER_SH", () => {
  it("writes the file as the run user, beside its name then renamed, and removes the stage", async () => {
    const stage = join(tmp, "stage");
    const dir = join(tmp, "data", "cache", "staging");
    const bin = join(tmp, "bin");
    mkdirSync(stage);
    mkdirSync(bin);
    writeFileSync(join(stage, "a1.mp4"), "video bytes");
    const runuser = join(bin, "runuser");
    writeFileSync(
      runuser,
      `#!/bin/bash
[ "$1" = -u ] && [ "$3" = -- ] || { echo "runuser: unexpected $*" >&2; exit 2; }
echo "$2" >> ${join(tmp, "ran-as")}
shift 3
exec "$@"
`,
    );
    chmodSync(runuser, 0o755);
    const proc = Bun.spawn(
      deliverArgv(stage, { dir, runUser: "svc-website" }, "a1.mp4"),
      {
        stdin: new TextEncoder().encode(BOX_DELIVER_SH),
        env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
        stderr: "pipe",
      },
    );
    expect(await proc.exited).toBe(0);
    expect(readFileSync(join(dir, "a1.mp4"), "utf8")).toBe("video bytes");
    expect(existsSync(join(dir, ".a1.mp4.partial"))).toBe(false);
    expect(readFileSync(join(tmp, "ran-as"), "utf8")).toBe("svc-website\n");
    expect(existsSync(stage)).toBe(false);
  });

  it("names the data dir only as an argument to runuser, never as a root write", () => {
    const rootLines = BOX_DELIVER_SH.split("\n").filter(
      (l) => l.includes('"$dir"') && !l.startsWith('runuser -u "$run_user" --'),
    );
    expect(rootLines).toEqual([]);
  });
});

function deps(over: Partial<UploadDeps>): UploadDeps {
  return {
    withDeployment: (_id, onResolved) =>
      onResolved({ kind: "ready", target: TARGET, compositionId: "website" }),
    sshRun: async () => ({
      ok: true,
      stdout: "",
      stderr: "",
      learnedHostKey: null,
    }),
    sshUpload: async () => ({ ok: true, learnedHostKey: null }),
    copyLocal: async () => {
      throw new Error("no local copy for a real box");
    },
    relativeToDataRoot: () => "cache/site-feeds-staging",
    ...over,
  };
}

describe("uploadOverSsh", () => {
  it("stages the file in a root-only dir, then has the run user deliver it", async () => {
    const steps: string[] = [];
    const answer = await uploadOverSsh(
      deps({
        sshRun: async (_t, argv, opts) => {
          steps.push(argv.join(" "));
          if (argv[0] === "bash") expect(opts?.stdin).toBe(BOX_DELIVER_SH);
          return {
            ok: true,
            stdout: `${STAGE}\n`,
            stderr: "",
            learnedHostKey: null,
          };
        },
        sshUpload: async (_t, local, remote) => {
          steps.push(`scp ${local} ${remote}`);
          return { ok: true, learnedHostKey: null };
        },
      }),
      "dep-1",
      DIR,
      "/tmp/local.bin",
      "att.bin",
    );
    expect(answer).toEqual({ kind: "uploaded" });
    expect(steps).toEqual([
      "mktemp -d /var/tmp/equin-upload.XXXXXXXXXX",
      `scp /tmp/local.bin ${STAGE}/att.bin`,
      `bash -s -- ${STAGE} /srv/equin/website/data/cache/site-feeds-staging att.bin svc-website`,
    ]);
  });

  it("refuses a stage mktemp did not answer as one", async () => {
    await expect(
      uploadOverSsh(
        deps({
          sshRun: async () => ({
            ok: true,
            stdout: "/srv/equin/website/data\n",
            stderr: "",
            learnedHostKey: null,
          }),
        }),
        "dep-1",
        DIR,
        "/tmp/f",
        "f",
      ),
    ).rejects.toThrow("not a stage under /var/tmp");
  });

  it("stops at a failed mktemp, naming the SSH failure", async () => {
    let uploaded = false;
    const answer = await uploadOverSsh(
      deps({
        sshRun: async () => ({
          ok: false,
          kind: "command-failed",
          message: "install failed",
          stderr: "denied",
          exitCode: 1,
          dial: null,
        }),
        sshUpload: async () => {
          uploaded = true;
          return { ok: true, learnedHostKey: null };
        },
      }),
      "dep-1",
      DIR,
      "/tmp/f",
      "f",
    );
    expect(answer).toEqual({
      kind: "ssh-failed",
      failure: "command-failed",
      message: "install failed",
      stderr: "denied",
    });
    expect(uploaded).toBe(false);
  });

  it("copies locally for a stand-in box, with no SSH", async () => {
    const copies: string[] = [];
    const answer = await uploadOverSsh(
      deps({
        withDeployment: (_id, onResolved) =>
          onResolved({ kind: "this-instance" }),
        sshRun: async () => {
          throw new Error("no SSH");
        },
        copyLocal: async (from, _dir, name) => {
          copies.push(`${from} -> ${name}`);
        },
      }),
      "dep-1",
      DIR,
      "/tmp/f",
      "g",
    );
    expect(answer).toEqual({ kind: "uploaded" });
    expect(copies).toEqual(["/tmp/f -> g"]);
  });

  it("answers an unresolved deployment as is", async () => {
    expect(
      await uploadOverSsh(
        deps({
          withDeployment: (_id, onResolved) =>
            onResolved({ kind: "no-ssh-key" } satisfies UploadTarget),
        }),
        "dep-1",
        DIR,
        "/tmp/f",
        "g",
      ),
    ).toEqual({ kind: "no-ssh-key" });
  });
});
