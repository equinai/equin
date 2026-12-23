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
 * The tool result waits for the answer: bounds on a system tool and a log this
 * code does not control. A read takes 1 to 3 s, 5.6 s after a 5 min call. No
 * read starts after the first bound; one that did may finish within the second.
 */
const LAST_READ_MS = 10_000;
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
 * What the kernel denied, on the whole machine, from `startedAtMs` (wall
 * clock, as the log's) until now. Only a process outside the sandbox can ask
 * (`log` refuses to run inside one).
 *
 * Reads until one of two things is in the log:
 *
 * - what `settles` looks for: a denial that is there answers by itself;
 * - a marker, a denial this makes of a file no other names: what was denied
 *   before it had its time to arrive, so an absence means something.
 *
 * Each read has a marker of its own, and any of them will do: under load the
 * kernel's log takes a record late or drops it. Measured 2026-12-23: of four
 * reads that had waited their whole bound for the one marker they made, three
 * markers were nowhere in the log afterwards and one was, late; in a calm
 * minute, 80 of 80 arrived. A process table read inside the sandbox
 * (`packages/proc-table`) logs one denial per process of the machine: about 19
 * reads a second lost most markers for 10 s at a time.
 */
export async function kernelDenialsSince(
  startedAtMs: number,
  settles: (denials: readonly KernelDenial[]) => boolean,
): Promise<DenialsRead> {
  if (MACOS_LOG === null || SANDBOX_EXEC === null)
    return {
      kind: "unreadable",
      why: "log or sandbox-exec is not in /usr/bin on this machine",
    };
  const start = performance.now();
  const spent = () => performance.now() - start;
  const left = () => Math.max(1, Math.ceil(TIMEOUT_MS - spent()));
  const markers = new Set<string>();
  let reads = 0;
  try {
    while (spent() < LAST_READ_MS) {
      const marker = `${DENIAL_MARKER}${randomUUID()}`;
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
      if (spent() >= TIMEOUT_MS) break;
      if (marked.status !== 1)
        return {
          kind: "unreadable",
          why: `the marker was not denied (${String(marked.status)}: ${marked.stderr.trim().slice(0, 200)})`,
        };
      markers.add(marker);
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
      if (shown.status !== 0) {
        // Killed by this function's own bound: that is no fault of `log`.
        if (spent() >= TIMEOUT_MS) break;
        return {
          kind: "unreadable",
          why: `log show ended with ${String(shown.status)}: ${shown.stderr.trim().slice(0, 200) || "(no output)"}`,
        };
      }
      reads++;
      const denials = parseKernelDenials(shown.stdout);
      if (
        settles(denials) ||
        denials.some((d) => d.target !== null && markers.has(d.target))
      )
        return { kind: "read", denials };
    }
    return {
      kind: "unreadable",
      why: `the kernel's log held neither the denial nor a marker after ${String(Math.round(spent() / 1000))} s (reads: ${String(reads)})`,
    };
  } catch (err) {
    return { kind: "unreadable", why: String(err) };
  }
}
