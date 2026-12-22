import { describe, expect, spyOn, test } from "bun:test";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { createOpProfiler } from "@plugins/debug/plugins/profiling/plugins/op-log/cli";
import {
  foldOpLines,
  type OpEvent,
} from "@plugins/debug/plugins/profiling/plugins/op-log/core";
import { CLI_NAME } from "@plugins/framework/plugins/cli/plugins/cli-name/core";
import type {
  Grant,
  GrantShare,
} from "@plugins/infra/plugins/host/plugins/host-admission/core";
import { asAppPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import {
  envName,
  readEnv,
} from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import { withEnv } from "@plugins/infra/plugins/launcher/plugins/env-names/core/testing";
import { spawnCaptured } from "@plugins/infra/plugins/spawn/core";
import { openLandReport, runLandPhase, takeLandPayload } from "./handoff";

const payload = {
  v: 1,
  pushId: "p-1",
  mode: "worktree",
  report: "/tmp/r.json",
};

describe("takeLandPayload", () => {
  test("no hand-off: not a land phase", async () => {
    await withEnv({ PUSH_LAND: undefined }, () => {
      expect(takeLandPayload()).toBeUndefined();
    });
  });

  test("reads the payload and takes it out of the env", async () => {
    await withEnv({ PUSH_LAND: JSON.stringify(payload) }, () => {
      expect(takeLandPayload()).toEqual({
        v: 1,
        pushId: "p-1",
        mode: "worktree",
        report: "/tmp/r.json",
      });
      // A descendant (the checks, a regen) must not inherit it.
      expect(readEnv("PUSH_LAND")).toBeUndefined();
    });
  });

  test("keeps which report version the driver reads", async () => {
    const newer = { ...payload, reads: 2 };
    await withEnv({ PUSH_LAND: JSON.stringify(newer) }, () => {
      expect(takeLandPayload()).toMatchObject({ v: 1, reads: 2 });
    });
  });

  test("a version it does not know fails loudly", async () => {
    await withEnv({ PUSH_LAND: JSON.stringify({ ...payload, v: 2 }) }, () => {
      expect(() => takeLandPayload()).toThrow(/cannot read the hand-off/);
    });
  });
});

const tmp = (): string => mkdtempSync(join(tmpdir(), "push-land-"));

describe("openLandReport", () => {
  const read = (path: string): unknown =>
    JSON.parse(readFileSync(path, "utf8"));

  test("is on disk from the start; a step shows as it runs, then as it ended", async () => {
    const dir = tmp();
    const path = join(dir, "report.json");
    const report = openLandReport({ report: path, reads: 2 });
    expect(read(path)).toMatchObject({ v: 2, steps: [], open: null });

    await report.step("checks", async () => {
      expect(read(path)).toMatchObject({ steps: [], open: { name: "checks" } });
    });
    expect(read(path)).toMatchObject({
      steps: [{ name: "checks" }],
      open: null,
    });
    expect(read(path)).not.toHaveProperty("outcome");

    report.complete("failed_checks");
    expect(read(path)).toMatchObject({ outcome: "failed_checks" });
    // Written atomically: no temp file left beside it.
    expect(readdirSync(dir)).toEqual(["report.json"]);
  });

  test("a step that throws has ended", async () => {
    const path = join(tmp(), "report.json");
    const report = openLandReport({ report: path, reads: 2 });
    await expect(
      report.step("normalize", () => Promise.reject(new Error("no"))),
    ).rejects.toThrow("no");
    expect(read(path)).toMatchObject({
      steps: [{ name: "normalize" }],
      open: null,
    });
  });

  test("a driver that names no version is written v1, exactly its shape", async () => {
    const path = join(tmp(), "report.json");
    const report = openLandReport({ report: path });
    await report.step("checks", async () => {
      expect(Object.keys(read(path) as object).sort()).toEqual([
        "startedAtMs",
        "steps",
        "v",
      ]);
    });
    expect(read(path)).toMatchObject({ v: 1, steps: [{ name: "checks" }] });
  });

  test("a newer driver is written the newest this code knows", () => {
    const path = join(tmp(), "report.json");
    openLandReport({ report: path, reads: 9 });
    expect(read(path)).toMatchObject({ v: 2 });
  });
});

// The driver against a land phase played by a script in the push's place: what
// it writes, and when, is the script's.
describe("runLandPhase", () => {
  const PUBLISH = 'publish() { cat > "$1.new" && mv "$1.new" "$1"; }';

  async function drive(
    script: string,
    opts: {
      report?: (root: string) => string;
      grantRun?: () => Promise<never>;
      onEvent?: (event: OpEvent) => void;
    } = {},
  ) {
    const root = asAppPath(tmp());
    const reportPath = opts.report?.(root) ?? join(root, "report.json");
    writeFileSync(
      join(root, CLI_NAME),
      `#!/bin/sh\nset -e\nR='${reportPath}'\n${PUBLISH}\n${script}\n`,
    );
    chmodSync(join(root, CLI_NAME), 0o755);
    const events: OpEvent[] = [];
    const seen: string[] = [];
    const profiler = createOpProfiler("push", {
      opId: "p-1",
      branch: "b",
      opSlug: "s",
      sink: (event) => {
        opts.onEvent?.(event);
        events.push(event);
        if (event.e === "step-start") {
          seen.push(event.name);
          // Lets the script go on: this step was heard while it ran.
          writeFileSync(join(root, `saw-${event.name}`), "");
        }
      },
    });
    const share = { units: 1, env: () => ({}) } as unknown as GrantShare;
    const grant = {
      units: 1,
      run:
        opts.grantRun ??
        ((fn: (s: GrantShare) => Promise<unknown>) => fn(share)),
    } as unknown as Grant;
    const result = await runLandPhase({
      root,
      pushId: "p-1",
      mode: "worktree",
      reportPath: asAppPath(reportPath),
      grant,
      profiler,
    });
    const state = foldOpLines(events).get("p-1")!;
    return { root, result, seen, state };
  }

  const at = Date.now();
  const v2 = (rest: object): string =>
    JSON.stringify({ v: 2, startedAtMs: at, steps: [], open: null, ...rest });
  const write = (json: string): string => `echo '${json}' | publish "$R"`;
  const until = (file: string): string =>
    `i=0; while [ ! -f '${file}' ]; do i=$((i+1)); [ $i -lt 300 ] || exit 9; sleep 0.05; done`;

  test("each step is live while the phase runs it", async () => {
    // The script waits, cwd = root, until the driver has shown each step.
    const { result, seen, state } = await drive(
      [
        write(v2({ open: { name: "normalize", startedAtMs: at + 1 } })),
        until("saw-normalize"),
        write(
          v2({
            steps: [{ name: "normalize", startedAtMs: at + 1, durationMs: 40 }],
            open: { name: "checks", startedAtMs: at + 50 },
          }),
        ),
        until("saw-checks"),
        write(
          v2({
            steps: [
              { name: "normalize", startedAtMs: at + 1, durationMs: 40 },
              { name: "checks", startedAtMs: at + 50, durationMs: 70 },
            ],
            outcome: "success",
          }),
        ),
      ].join("\n"),
    );
    expect(result).toEqual({ kind: "success" });
    expect(seen).toEqual(["land-boot", "normalize", "checks"]);
    expect(state.openSteps).toEqual([]);
    // Closed with the length the phase measured, each recorded once.
    expect(
      state.steps
        .filter((s) => s.name !== "land-boot")
        .map((s) => [s.name, s.durationMs]),
    ).toEqual([
      ["normalize", 40],
      ["checks", 70],
    ]);
  });

  test("a last step written just before the exit is not missed", async () => {
    const { state } = await drive(
      write(
        v2({
          steps: [
            { name: "push-main", startedAtMs: at + 1, durationMs: 5 },
            { name: "ff-merge", startedAtMs: at + 6, durationMs: 7 },
          ],
          outcome: "success",
        }),
      ),
    );
    expect(state.steps.map((s) => s.name).sort()).toEqual([
      "ff-merge",
      "land-boot",
      "push-main",
    ]);
  });

  test("an older land phase: v1 is read, its payload still one it accepts", async () => {
    const { root, result, state } = await drive(
      [
        `printf %s "$${envName("PUSH_LAND")}" > payload.json`,
        write(
          JSON.stringify({
            v: 1,
            startedAtMs: at,
            steps: [{ name: "checks", startedAtMs: at + 1, durationMs: 9 }],
            outcome: "failed_checks",
          }),
        ),
        "exit 1",
      ].join("\n"),
    );
    expect(result).toEqual({ kind: "failed_checks", exitCode: 1 });
    expect(state.steps.map((s) => s.name).sort()).toEqual([
      "checks",
      "land-boot",
    ]);
    // The shape before `reads`: v 1, and unknown keys dropped.
    const V1Payload = z.object({
      v: z.literal(1),
      pushId: z.string().min(1),
      mode: z.enum(["worktree", "from-main"]),
      report: z.string().min(1),
    });
    const given = JSON.parse(readFileSync(join(root, "payload.json"), "utf8"));
    expect(V1Payload.parse(given)).toMatchObject({ v: 1, pushId: "p-1" });
  });

  test("a phase killed in a step leaves none open; one with no report died in its boot", async () => {
    const killed = await drive(
      `${write(v2({ open: { name: "checks", startedAtMs: at } }))}\n${until("saw-checks")}\nexit 1`,
    );
    expect(killed.result).toEqual({ kind: "error", exitCode: 1 });
    expect(killed.state.openSteps).toEqual([]);
    expect(killed.state.steps.map((s) => s.name)).toContain("checks");

    const boot = await drive("exit 3");
    expect(boot.result).toEqual({ kind: "error", exitCode: 3 });
    expect(boot.state.steps.map((s) => s.name)).toEqual(["land-boot"]);
  });

  test("a watch that cannot be armed: the phase lands, its steps recorded at the end", async () => {
    const errors = spyOn(console, "error").mockImplementation(() => {});
    // The report's directory is made by the phase: nothing to watch before it.
    const { result, state } = await drive(
      [
        `mkdir "\${R%/*}"`,
        write(
          v2({
            steps: [{ name: "checks", startedAtMs: at + 1, durationMs: 9 }],
            outcome: "success",
          }),
        ),
      ].join("\n"),
      { report: (root) => join(root, "later", "report.json") },
    );
    expect(result).toEqual({ kind: "success" });
    expect(state.steps.map((s) => s.name).sort()).toEqual([
      "checks",
      "land-boot",
    ]);
    expect(errors).toHaveBeenCalledTimes(1);
    errors.mockRestore();
  });

  test("steps that cannot be written to the op log do not stop the landing", async () => {
    const errors = spyOn(console, "error").mockImplementation(() => {});
    const { result } = await drive(
      write(
        v2({
          steps: [{ name: "checks", startedAtMs: at + 1, durationMs: 9 }],
          outcome: "success",
        }),
      ),
      {
        onEvent: (event) => {
          if (event.e.startsWith("step-")) throw new Error("ENOSPC");
        },
      },
    );
    expect(result).toEqual({ kind: "success" });
    expect(errors).toHaveBeenCalledTimes(1);
    errors.mockRestore();
  });

  test("a spawn that throws reaches the caller, and the process can still exit", async () => {
    await expect(
      drive("", { grantRun: () => Promise.reject(new Error("spawn failed")) }),
    ).rejects.toThrow("spawn failed");

    // In a process of its own: a watch left open would keep it alive for good.
    const root = tmp();
    const child = await spawnCaptured(
      [
        process.execPath,
        "-e",
        `import { runLandPhase } from ${JSON.stringify(join(import.meta.dir, "handoff.ts"))};
         import { createOpProfiler } from "@plugins/debug/plugins/profiling/plugins/op-log/cli";
         await runLandPhase({
           root: ${JSON.stringify(root)}, pushId: "p-1", mode: "worktree",
           reportPath: ${JSON.stringify(join(root, "report.json"))},
           grant: { units: 1, run: () => Promise.reject(new Error("spawn failed")) },
           profiler: createOpProfiler("push", { opId: "p-1", branch: "b", opSlug: "s", sink: () => {} }),
         }).catch((err) => console.log("threw", err.message));`,
      ],
      { cwd: import.meta.dir, timeoutMs: 20_000 },
    );
    expect(child.stdout).toContain("threw spawn failed");
    expect(child.exitCode).toBe(0);
  }, 30_000);
});
