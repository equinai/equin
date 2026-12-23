/**
 * `./equin box run|sql|enroll` — look at a deployed site's box (its server)
 * as the agents' read-only account, `equin-inspect` (apps/deploy/box-access):
 * logs, files, processes, config, and the database through a read-only role.
 * Any command; the account's permissions are what refuse a change, and the
 * box records every command in journald. Never the deploy key.
 *
 * `--server` addresses a server itself (a machine that hosts no site): tiers
 * 1 and 3. `enroll` installs box access on such a machine.
 *
 * Design: `research/2026-11-25-global-box-investigation-access.md`,
 * `research/2026-12-18-global-box-access-for-a-machine-without-a-site.md`.
 */
import { defineCliCommand } from "@plugins/framework/plugins/cli/core";

export interface BoxOptions {
  site?: string;
  server?: string;
  out?: string;
  tier?: string;
  /** `box run` only. */
  stdin?: boolean;
}

const siteOption = {
  flags: "--site <composition>",
  description:
    "The deployed site (its composition, e.g. website). Default: the only deployment with a hostname.",
};
const serverOption = {
  flags: "--server <name|id>",
  description:
    "The server itself instead of a site (a machine that hosts none, enrolled with `box enroll`): tiers 1 and 3 only.",
};
const outOption = {
  flags: "--out <file>",
  description:
    "Write stdout to this file instead (put it in your scratch dir) — for log windows and table dumps.",
};

const tierOption = {
  flags: "--tier <n>",
  description:
    "1 (default): read-only as equin-inspect. 2: as the site's equin-site-<site> (sudo -u svc-<site>, restart the site's unit). 3: as root. Tiers 2 and 3 run only inside a window the user opened: ask with the MCP tool request_permission (permission box.window).",
};

const stdinOption = {
  flags: "--stdin",
  description:
    "Forward the input piped to this command to the remote one (`… --stdin 'cat >/var/tmp/x' < file`), with --tier 3 only. It is written to a temporary file here and on the box (removed after) and must arrive within the command's 600 s; the box journals its sha256 and runs the command only if the bytes match.",
};

export interface BoxEnrollOptions {
  host?: string;
  user?: string;
  port?: string;
}

export default defineCliCommand({
  name: "box",
  description:
    "Investigate a deployed site's server (or, with --server, a machine that hosts no site) read-only as equin-inspect: any shell command, or SQL as a read-only role. Audited on the box. --tier 2|3 changes it, inside a window the user opened (request_permission, permission box.window). `enroll` installs it on a machine with no site.",
  subcommands: [
    defineCliCommand<[string], BoxOptions>({
      name: "run",
      description:
        "Run one shell command on the site's box as equin-inspect: reads journald (journalctl -u equin@<site> -u caddy), /var/log, the edge access log, the app's logs, /proc, /etc, the releases. Writes, restarts, secrets and the network are refused by the box.",
      arguments: [
        {
          name: "<command>",
          description: "The shell command, as ONE quoted argument",
        },
      ],
      options: [siteOption, serverOption, outOption, tierOption, stdinOption],
      run: () => import("./run"),
    }),
    defineCliCommand<[string], BoxOptions>({
      name: "sql",
      description:
        "Run SQL on the site's database as the read-only role equin_inspect (every table readable; writes refused; 30 s statement timeout). Plain SQL only: a backslash (psql meta-command) is refused.",
      arguments: [
        {
          name: "<sql>",
          description: "The SQL, as ONE quoted argument",
        },
      ],
      options: [
        siteOption,
        // Declared so it is refused in words, not as an unknown option.
        {
          flags: "--server <name|id>",
          description: "Refused: a server addressed by itself has no database.",
        },
        outOption,
        {
          flags: "--tier <n>",
          description:
            "1 (default): the read-only role. 2: the site's own role (writes land), inside a tier-2 window from request_permission (permission box.window).",
        },
      ],
      run: () => import("./sql"),
    }),
    defineCliCommand<[string], BoxEnrollOptions>({
      name: "enroll",
      description:
        "Install box access on a machine that hosts no site: the read-only account (tier 1) and root's window gate (tier 3). With --user: the USER's own first enrollment, in their terminal, from main's checkout (their ssh and sudo ask for the passphrase and password; no deploy key is made). Without: re-run the install as root inside your open tier-3 window.",
      arguments: [
        {
          name: "<name>",
          description: "The server's name in the registry (e.g. ms-a2)",
        },
      ],
      options: [
        {
          flags: "--host <address>",
          description:
            "The machine's address (needed the first time; with --user).",
        },
        {
          flags: "--user <login>",
          description:
            "Your own login on the machine, with sudo. Its presence selects the terminal enrollment.",
        },
        {
          flags: "--port <n>",
          description: "sshd's port (default 22; with --user).",
        },
      ],
      run: () => import("./enroll"),
    }),
  ],
});
