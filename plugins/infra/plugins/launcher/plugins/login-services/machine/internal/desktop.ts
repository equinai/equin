import { exists, readdir } from "@plugins/packages/plugins/timed-fs/core";

/**
 * Whether this machine has a desktop a `graphical` login service can show on:
 * `{ desktop: true }`, or `{ desktop: false, why, evidence }` — `why` in a
 * person's words (what `start` prints when it leaves such a service out),
 * `evidence` the raw facts.
 *
 * - macOS: always (a LaunchAgent in the Aqua session; with nobody logged in,
 *   it waits for the next login).
 * - Linux: a desktop SESSION installed — a display manager enabled (systemd's
 *   `display-manager.service` alias) or a session to log into
 *   (`/usr/share/xsessions`, `/usr/share/wayland-sessions`). That is what a
 *   `graphical` unit is tied to: it is `WantedBy=graphical-session.target`,
 *   which only a desktop session reaches. So an install over SSH onto a
 *   desktop machine still adds it for the next login, while a headless server
 *   never builds or registers one. NOT `systemctl get-default`: Ubuntu Server
 *   and cloud images boot `graphical.target` with no desktop at all.
 *
 * A display in the environment (`DISPLAY` / `WAYLAND_DISPLAY`) is NOT a
 * desktop: WSLg sets both in every WSL 2 shell to draw single windows on
 * Windows, with no session, no tray host, and a display the user manager's
 * services cannot open — the menu-bar helper aborted on every launch there
 * (2026-12-15, Windows 11, WSL 3.0.5, Ubuntu 26.04). `ssh -X`, Xvfb and a
 * container's forwarded socket are the same: a display, no desktop session.
 */
export type HostDesktop =
  | { readonly desktop: true }
  | {
      readonly desktop: false;
      readonly why: string;
      readonly evidence: string;
    };

const DISPLAY_MANAGER = "/etc/systemd/system/display-manager.service";
const SESSION_DIRS = ["/usr/share/xsessions", "/usr/share/wayland-sessions"];

/** What {@link judgeDesktop} decides from, read off a Linux machine. */
export interface DesktopFacts {
  displayManager: boolean;
  /** The `.desktop` session files found in {@link SESSION_DIRS}. */
  sessions: readonly string[];
  /** `DISPLAY` / `WAYLAND_DISPLAY` as this process sees them — evidence only. */
  display: string | null;
}

export async function hostDesktop(): Promise<HostDesktop> {
  if (process.platform !== "linux") return { desktop: true };
  const sessions: string[] = [];
  for (const dir of SESSION_DIRS) {
    if (!(await exists(dir))) continue;
    sessions.push(
      ...(await readdir(dir)).filter((f) => f.endsWith(".desktop")),
    );
  }
  const display = [
    ["DISPLAY", process.env.DISPLAY],
    ["WAYLAND_DISPLAY", process.env.WAYLAND_DISPLAY],
  ]
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}=${v}`)
    .join(" ");
  return judgeDesktop({
    displayManager: await exists(DISPLAY_MANAGER),
    sessions,
    display: display === "" ? null : display,
  });
}

/** The judgment alone, pure (unit-tested): a desktop session, or why not. */
export function judgeDesktop(facts: DesktopFacts): HostDesktop {
  if (facts.displayManager || facts.sessions.length > 0)
    return { desktop: true };
  return {
    desktop: false,
    why: "this computer has no desktop to show it on",
    evidence: [
      `no ${DISPLAY_MANAGER}, no session in ${SESSION_DIRS.join(" or ")}`,
      ...(facts.display === null
        ? []
        : [
            `(${facts.display} is set, but a display is not a desktop session)`,
          ]),
    ].join(" "),
  };
}
