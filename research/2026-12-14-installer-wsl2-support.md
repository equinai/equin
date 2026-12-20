# Installing equin on Windows through WSL2

## Context

Users are asking how to install equin on Windows. A native Windows port is months of work: launchd/systemd services, ~50 `bun:ffi` libc users, flock, signals, a bash installer, Postgres/PgBouncer builds. equin already installs on Ubuntu, and WSL2 *is* Ubuntu in a VM, so the cheap path is: **support Windows through WSL2, and say so.**

Nothing in the repo mentions WSL today: under WSL2 every check takes the plain-Linux path (`install.sh` tests `Darwin` vs not; TS tests `process.platform === "linux"`). Most of it should just work. The exploration found these friction points:

| # | Friction | Where |
|---|---|---|
| F1 | systemd is off in some WSL distros (older WSL, non-Ubuntu, user-disabled). `systemctl` is still on PATH, so equin picks systemd and `systemctl --user` / `loginctl enable-linger` fail with an obscure error. | `install.sh:~627-637` (tools step), `login-services/machine/internal/host.ts:12` (checks `Bun.which("systemctl")`, not a running user manager) |
| F2 | WSL1 has no real Linux kernel (no systemd, fake `/proc`, no inotify semantics). | nowhere detected |
| F3 | Installing under `/mnt/c/...` (DrvFs) breaks or slows flock, inotify and git. | `INSTALL_DIR` / `--dir`, `install.sh:424` |
| F4 | Default WSL user can be root (some distros) → the existing refusal doesn't say how to fix it on WSL. | `install.sh:~527` |
| F5 | No browser inside the distro; `xdg-open` is usually missing. | `install.sh` `open_thing` (`:2234`), window `rust/src/main.rs:647` `open_url` |
| F6 | **Does equin keep running?** WSL stops a distro shortly after its last Windows-side process exits; systemd services may not keep it alive, and nothing starts it at Windows login. Linger means nothing here. | measured 2026-12-20, fixed by `.wslconfig` (§ 4) |
| F7 | WSLg sets `DISPLAY`/`WAYLAND_DISPLAY`, so the menu-bar tray (`ksni`, needs a StatusNotifierWatcher WSLg doesn't have) is attempted. | `login-services/.../desktop.ts` `hostDesktop`, `companions/menu-bar` |
| F8 | Does the Windows browser reach `http://equin.localhost:87xx`? The gateway binds `127.0.0.1` + `[::1]`, which WSL's localhost forwarding relays. Chrome/Edge/Firefox resolve `*.localhost` to loopback themselves; `gateway/proxy.go:125` already has a bare-`localhost` fallback. | expected OK, verify |

Already fine (from source, to confirm on a machine): `/proc` readers, `libc.so.6` ffi (glibc), inotify on ext4, Playwright `install-deps` on Ubuntu, IPv6-less loopback (`gateway/main.go:691` tolerates `[::1]` failing), sleep detection (already "unknown" on Linux).

## Approach

Treat WSL2 as Linux and fix only what's different. Each check lives in one place and states the fix. No Windows-side code unless F6 forces it.

### 1. Installer preflight on WSL: `install.sh`

- One `wsl_kind` helper: `none` / `wsl1` / `wsl2`. Use `WSL_DISTRO_NAME` plus `/proc/sys/fs/binfmt_misc/WSLInterop`. WSL1 is the one without a real kernel; check `/proc/version` for `microsoft-standard` (WSL2) against `Microsoft` (WSL1).
- Run it in the existing preflight, next to `sandbox_check`, before any step:
  - **WSL1** → `fail`: "convert it with `wsl --set-version <distro> 2` in PowerShell".
  - **systemd not running** (PID 1 isn't systemd) → `fail` with the exact fix: add `[boot]\nsystemd=true` to `/etc/wsl.conf`, run `wsl --shutdown` in PowerShell, reopen. Today's tools step would fail later with a worse message.
  - **Install dir under `/mnt/`** → `fail`: install in the Linux home (`~/equin`). Applies to `--dir` and to running `./install.sh` from a checkout there.
  - **root**: extend the existing root refusal on WSL with how to create a user and make it the default (`/etc/wsl.conf` `[user] default=`).
- `SYS_DESC` says `Windows (WSL2) <arch>`, so reports and the done screen name it.
- Messages follow the installer's five message rules (`plugins/installer/CLAUDE.md`).

### 2. Pick systemd only when it is running: login-services

`loginServiceManager()` (`login-services/machine/internal/host.ts`) picks systemd because `systemctl` is on PATH. Make it pick systemd only when the user manager is reachable: the private socket `/run/user/<uid>/systemd/private`, the same test as `userScopeHost()` in `packages/systemd-scope/core/internal/scope.ts:69`. Move that test into one shared spot rather than copying it. Without a manager, `start` already falls back to a detached spawn and says so.

This is a plain Linux fix (containers too), not a WSL special case. With the step 1 preflight, a WSL user should never reach it.

### 3. Opening the browser from WSL

- In `install.sh` `open_thing` and the installer window's `open_url`: on WSL, open through Windows with `wslview` if present, else `explorer.exe "<url>"` (always on PATH through interop).
- `open_thing` and `open_url` are the only two openers, so they stay the single place.
- `./equin`'s own openers, if any, get the same treatment (grep `xdg-open`).

### 4. Keeping equin running (F6): measure, then decide

First measure on a real WSL2 machine:
- after closing the terminal, does the gateway stay up?
- after a Windows reboot, does it start?

Depending on the result:
- **Stays up / restarts with the distro:** document "open Ubuntu once after a reboot" and stop there.
- **Dies with the terminal:** add a Windows-side start. The installer registers a Windows Scheduled Task at logon that starts the distro (`wsl.exe -d <distro> --exec /usr/bin/true` is enough once systemd services keep it alive, otherwise a long-lived `wsl.exe` process).
  - Register it with `schtasks.exe` through interop, run from `./equin start` so `stop` and uninstall can remove it. This is a login service, so it belongs in `login-services` as the host manager for WSL rather than an `install.sh` one-off.
  - Design it after the measurement, in its own task.

**Measured (2026-12-20)** on a Windows 11 VM (build 26200, WSL 3.0.5, Ubuntu
26.04, release v2026.12.15 installed with the README command):

- **Dies with the terminal.** After a one-shot `wsl.exe -d Ubuntu --exec
  /bin/true`, equin answered at t+15 s; at t+30 s the distribution was Stopped
  and the address refused connections. systemd user services with linger on
  stop with it.
- **After a Windows reboot** (auto-logon) the distribution is Stopped, equin
  down until Ubuntu is opened. Opening it once is enough: systemd starts equin
  with nothing typed, and the terminal can be closed at once.
- **`instanceIdleTimeout=-1` under `[general]`** in the Windows user's
  `%UserProfile%\.wslconfig` keeps it running: after `wsl --shutdown` and a
  one-shot start, Running and HTTP 200 at t+20, 60 and 150 s. `[wsl2]
  vmIdleTimeout=-1` is not needed.
- **Not into a running instance.** Written while the distribution ran (a
  hidden attached `wsl.exe`), then detached: Stopped by t+20 s. The next start
  after that natural stop, with no `wsl --shutdown`, read it: Running and 200 at
  t+20, 60 and 150 s.

**Decision (the user):** the `.wslconfig` setting only — no Windows logon
task. After each Windows restart the user opens Ubuntu once.

**Shipped:** the install's start step writes the setting (`wsl_keep_running`
in `install.sh`: the file found through interop, an existing file and
`[general]` respected, the old one kept in the run dir), and the done screen
says what changed for the whole Windows account and what to do: close every
window of it, wait a minute, open Ubuntu again once; after a Windows restart, open it
once. Details: [`plugins/installer`](../plugins/installer/CLAUDE.md#windows-through-wsl-2-experimental).

### 5. Desktop features on WSLg (F7)

- `hostDesktop` (`login-services/.../desktop.ts`) should not offer the tray when no tray host exists. Check what `ksni` does on WSLg first.
  - If it fails loudly or hangs, treat a session with no StatusNotifierWatcher on D-Bus as "no tray". That is a generic test that also helps minimal Linux window managers, not a WSL special case.
- **Done (2026-12-20)**, from the real install (Windows 11 VM, WSL 3.0.5, Ubuntu 26.04): the helper aborted at every launch (`Failed to initialize GTK`, tao panic, `status=6/ABRT`, systemd gave up after 5) while the install said `done`. The cause was one level up, in `hostDesktop`: it counted `DISPLAY` / `WAYLAND_DISPLAY` as a desktop, but a `graphical` unit is tied to `graphical-session.target`, which only a desktop session reaches, and WSL has none. It now decides from a desktop session alone, so WSL is no special case. `./equin start` also checks every service it started is still the same process 5 s later (`staysUp`), turns off one that stopped, and reports it (an installer notice; in an install the start step's optional-part pause, Try again / Skip), on every OS. A graphical unit loaded outside a desktop session (over SSH) is only enabled, for the next login.
- The installer window isn't the default view (`DEFAULT_VIEW=terminal`), so nothing to do; `--probe` already falls back.

### 6. Docs

- README and `docs/setup.md` get a **Windows** section:
  1. `wsl --install` in PowerShell (Ubuntu, WSL2, systemd on by default).
  2. Open Ubuntu.
  3. The usual one-line install.
  4. Open the printed URL in your Windows browser.
- Plus the F6 outcome (what happens after reboot).
- equin.ai's install instructions, if they list platforms: same note.

## Decision: ship as experimental

No WSL2 test machine is available. This Mac (Apple Silicon) can't run WSL2 in a VM: Apple's nested virtualization is for Linux guests only, so a Windows ARM guest gets WSL1. The user chose to ship A + B + docs marked **experimental**, and ask a Windows user to try it. F6 (keep-alive), F7 (tray) and F8 (browser reach) stay unverified until someone reports back. The docs say so plainly, and tell the user what to do if equin stopped: open Ubuntu, `./equin start`.

## Tasks (supervisor mode)

| Task | Depends on | Notes |
|---|---|---|
| A. WSL preflight + `SYS_DESC` + WSL browser opener (`install.sh`, installer window `open_url`) | — | Steps 1 and 3. Unit-test through the existing `stage0` / `dry-run` bash tests with faked probe paths (make the probed `/proc` paths overridable for tests). |
| B. `loginServiceManager` picks systemd only with a running user manager; share the socket test with `systemd-scope` | — | Step 2. Unit test with the `exists` stub pattern of `scope.test.ts`. |
| C. Docs: an **experimental** Windows (WSL2) section in README + `docs/setup.md` | A | Step 6. Lists what is unverified (running after the terminal closes or after a reboot, the tray). Says how to report a problem (the installer's report link / a GitHub issue). |

Not filed now, only when a Windows user reports back (tracked in Parking):
- start at Windows login (step 4: keep-alive shipped as the `.wslconfig` setting; the user decided against a logon task);
- tray on WSLg (step 5);
- WSL2 in CI. GitHub's Windows runners have no nested virtualization; a cloud Windows VM could do it later.

## Verification

- A, B: `./equin test` on the touched tests; `install.sh --dry-run` unchanged on macOS/Linux; `./equin check`.
- On this Mac, inside a Linux VM (tart), fake the WSL markers to exercise each preflight branch's message: WSL1, systemd off, `/mnt/` dir, root.
- On native Linux: an Ubuntu tart VM with systemd's user manager stopped, to check B's fallback to a detached gateway.
- Real WSL2: not verified here. That is why the docs say experimental.
