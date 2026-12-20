import { dirname } from "node:path";

/**
 * What a confined child may reach, every path already resolved (`realpath`):
 * the sandbox matches the path the kernel sees, so `/tmp/x` would match
 * nothing (`/private/tmp/x` does).
 */
export interface ProfileInput {
  readOnly: readonly string[];
  workDir: string;
  socketDir: string | undefined;
  machServices: readonly string[];
}

export interface Profile {
  /** The profile text: constant for a given count of paths and services. */
  text: string;
  /** `-D NAME=value` pairs the text reads through `(param "NAME")`. */
  params: readonly (readonly [name: string, value: string])[];
}

/**
 * The sandbox profile of a confined child.
 *
 * Every path and service name reaches the profile as a `-D` parameter, never
 * as text pasted into it: a path holding `"` or `)` cannot add a rule.
 *
 * - Nothing is allowed that is not listed (`deny default`); `bsd.sb` is the
 *   system's own baseline for a command-line program (its libraries, `/dev`
 *   nodes, the services libSystem itself needs).
 * - No network. The one exception is a unix socket inside `socketDir`, for a
 *   program that talks to itself over one.
 * - Reads: the system's own folders, `readOnly`, `workDir`. `/Users` and
 *   `/Volumes` are denied after the allows, so no system path that happens to
 *   sit there is readable; `readOnly` and `workDir` are re-allowed after that
 *   (the last matching rule wins), since they are usually under a home.
 * - A program resolving a path lists each folder on the way (LibreOffice does,
 *   for the file it is handed): the ancestors of every allowed path may be
 *   listed — names only, never a file's content.
 * - `file-read-metadata` everywhere: `stat` on a path says it exists, which
 *   path resolution needs and which gives no content away.
 */
export function confinedProfile(input: ProfileInput): Profile {
  const params: [string, string][] = [];
  const param = (prefix: string, value: string): string => {
    const name = `${prefix}${params.length}`;
    params.push([name, value]);
    return `(param "${name}")`;
  };
  const readOnly = input.readOnly.map((p) => `(subpath ${param("RO", p)})`);
  const work = `(subpath ${param("WORK", input.workDir)})`;
  const socket =
    input.socketDir === undefined
      ? undefined
      : `(subpath ${param("SOCK", input.socketDir)})`;
  const ancestors = ancestorsOf([
    ...input.readOnly,
    input.workDir,
    ...(input.socketDir === undefined ? [] : [input.socketDir]),
  ]).map((p) => `(literal ${param("ANC", p)})`);
  const services = input.machServices.map(
    (s) => `(global-name ${param("MACH", s)})`,
  );

  const lines = [
    "(version 1)",
    "(deny default)",
    '(import "bsd.sb")',
    "(deny network*)",
    "(allow process-fork)",
    `(allow process-exec ${readOnly.join(" ")})`,
    "(allow signal (target self))",
    "(allow sysctl-read)",
    "(allow ipc-posix-shm*)",
    "(allow file-read-metadata)",
    "(allow file-read*",
    '  (literal "/")',
    '  (subpath "/System") (subpath "/usr") (subpath "/bin") (subpath "/sbin")',
    '  (subpath "/Library/Fonts")',
    '  (subpath "/private/etc") (subpath "/private/var/db/timezone") (subpath "/dev"))',
    '(deny file-read* (subpath "/Users") (subpath "/Volumes"))',
    `(allow file-read* ${[...readOnly, work].join(" ")})`,
    ...(ancestors.length > 0
      ? [`(allow file-read-data ${ancestors.join(" ")})`]
      : []),
    `(allow file-write* ${work} (literal "/dev/null") (literal "/dev/dtracehelper"))`,
    ...(socket === undefined
      ? []
      : [
          `(allow file-read* file-write* ${socket})`,
          `(allow network-bind network-inbound network-outbound ${socket})`,
        ]),
    ...(services.length > 0
      ? [`(allow mach-lookup ${services.join(" ")})`]
      : []),
  ];
  return { text: lines.join("\n"), params };
}

/** Every strict ancestor folder of `paths` except `/`, each once. */
export function ancestorsOf(paths: readonly string[]): string[] {
  const seen = new Set<string>();
  for (const path of paths) {
    for (
      let dir = dirname(path);
      dir !== "/" && dir !== ".";
      dir = dirname(dir)
    )
      seen.add(dir);
  }
  return [...seen].sort();
}
