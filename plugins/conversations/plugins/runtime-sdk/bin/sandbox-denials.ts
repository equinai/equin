import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import {
  DENIAL_MARKER,
  parseKernelDenials,
  type KernelDenial,
} from "@plugins/infra/plugins/launcher/plugins/agent-sandbox/core";
import { MACOS_LOG, SANDBOX_EXEC } from "@plugins/infra/plugins/paths/server";

/** What the kernel denied, or why its log could not say. */
export type DenialsRead =
  | { kind: "read"; denials: KernelDenial[] }
  | { kind: "unreadable"; why: string };

/**
 * The tool result waits for the answer: a bound on all of it, on a system
 * tool and a log this code does not control. A read takes 1 to 3 s.
 */
const TIMEOUT_MS = 30_000;

function run(
  bin: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<{ status: number | string; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      stdio: ["ignore", "pipe", "pipe"],
      timeout: timeoutMs,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (d: string) => {
      stdout += d;
    });
    child.stderr.setEncoding("utf8").on("data", (d: string) => {
      stderr += d;
    });
    child.on("error", reject);
    child.on("close", (code, signal) =>
      resolve({ status: code ?? signal ?? "no status", stdout, stderr }),
    );
  });
}

/**
 * Everything the kernel denied, on the whole machine, from `startedAtMs` (wall
 * clock, as the log's) until now. Only a process outside the sandbox can ask
 * (`log` refuses to run inside one).
 *
 * A denial reaches the log late on a loaded machine (measured 2026-12-23: a
 * read right after the call missed two of six, both there minutes later), so
 * an absence means nothing by itself. This makes a denial of its own, of a
 * file no other names, and reads until the log holds it: what was denied
 * before it is then there too.
 */
export async function kernelDenialsSince(
  startedAtMs: number,
): Promise<DenialsRead> {
  if (MACOS_LOG === null || SANDBOX_EXEC === null)
    return {
      kind: "unreadable",
      why: "log or sandbox-exec is not in /usr/bin on this machine",
    };
  const marker = `${DENIAL_MARKER}${randomUUID()}`;
  const start = performance.now();
  const left = () => Math.ceil(TIMEOUT_MS - (performance.now() - start));
  try {
    const marked = await run(
      SANDBOX_EXEC,
      [
        "-p",
        `(version 1)(allow default)(deny file-write-create (literal "${marker}"))`,
        "touch",
        marker,
      ],
      left(),
    );
    if (marked.status !== 1)
      return {
        kind: "unreadable",
        why: `the marker was not denied (${String(marked.status)}: ${marked.stderr.trim().slice(0, 200)})`,
      };
    while (left() > 0) {
      const shown = await run(
        MACOS_LOG,
        [
          "show",
          "--start",
          `@${String(Math.floor(startedAtMs / 1000))}`,
          "--style",
          "ndjson",
          "--predicate",
          'sender == "Sandbox" AND NOT eventMessage CONTAINS "sysctl-read"',
        ],
        left(),
      );
      if (shown.status !== 0)
        return {
          kind: "unreadable",
          why: `log show ended with ${String(shown.status)}: ${shown.stderr.trim().slice(0, 200) || "(no output)"}`,
        };
      const denials = parseKernelDenials(shown.stdout);
      if (denials.some((d) => d.target === marker))
        return { kind: "read", denials };
    }
    return {
      kind: "unreadable",
      why: `the log was still behind after ${String(TIMEOUT_MS / 1000)} s`,
    };
  } catch (err) {
    return { kind: "unreadable", why: String(err) };
  }
}
