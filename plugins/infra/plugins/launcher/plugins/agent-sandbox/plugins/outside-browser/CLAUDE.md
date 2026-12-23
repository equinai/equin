# outside-browser

A browser for a script that runs inside the Agent Bash sandbox. Chromium
cannot start there: it registers a Mach service at start
(`bootstrap_check_in org.chromium.Chromium.MachPortRendezvousServer.<pid>:
Permission denied (1100)`) and no sandbox setting allows it. The user's
decision (dec-1797779527-ox93hi): a sandboxed agent gets its browser from a
process outside the sandbox, and nothing is exempted from the sandbox for it.

## How

1. **The script** (`leaseOutsideBrowser({ display })`, `core/`) listens on a
   Unix socket in its temp dir — the lease — and POSTs
   `/api/agent-sandbox/outside-browsers` to the backend that launched its
   agent (`EQUIN_PARENT_URL`, the origin its MCP client dials).
2. **The backend** (`machine/internal/start.ts`) bundles `bin/lease.ts`
   (`infra/spawn/daemon/bundle`, as the agent-browser host is) and launches it
   detached, outside the sandbox. Detached and bundled because main's backend
   is swapped out on every push and its checkout is a slot: a lease must
   outlive both. It answers once the process is spawned.
3. **The lease process** connects to the script's socket, reads the request's
   token from it (the script's socket says it first; any other socket does
   not, and the process leaves having launched and written nothing), launches the
   backend's installed Chromium as a Playwright browser server on `127.0.0.1`
   (`launchChromiumServer`, `infra/deps/playwright-browser`), and writes one
   line there: the server's endpoint and its Playwright version, or why it has
   no browser.
   Before the launch it says whose browser it is: the process at the other end
   of that socket, as the kernel names it (`bin/internal/peer-pid.ts`), in a
   `works-for` marker (`infra/host/host-admission`). Main's owner sampler then
   counts the browser as the script's run, not as this backend.
4. The script `chromium.connect(endpoint)`s and works as usual. When the
   socket closes — `release()`, the script's exit, a kill — the lease process
   closes the browser and exits. Nothing polls. Left behind: the temp dir of
   a script that was killed (an empty `ob-…` folder with its socket file), and
   a failed lease's log.

Callers: the e2e harness's `withBrowser` (`e2e-harness/e2e/browser.ts`) and the
layout geometry suite's measurer (`css/layout-harness`), each only when
`insideOsSandbox()`. Outside the sandbox both launch their own Chromium as
before, and `launchChromium` / `launchPersistentChromium` refuse inside it at
once, naming this.

## What the script cannot choose

The request carries the display (`headless-shell` | `chrome`, the harness's two
windowless ones), the socket path and the token that socket says. The lease process decides the launch:
the backend's own install, its arguments, a throwaway profile, Playwright's own
temp artifacts folder — all outside the script's reach, because a connected
client is denied a launch of its own (`denyLaunch`).

Files the script asks the browser for do not become writes outside the
sandbox's list:

- a context's `recordVideo.dir` is dropped by Playwright's server; the video
  is recorded in the server's artifacts folder (a temp dir of the lease
  process, removed with the browser) and comes back through `video.saveAs()`;
- traces, HARs and downloads are written there too and streamed to the
  client, which saves them itself — inside the sandbox, to where it may write;
- screenshots, PDFs and storage state are bytes the client writes.

Measured with Playwright 1.66.1: `newContext({ recordVideo: { dir } })` on a
connected browser creates nothing at `dir`.

Not closed, two ways a script can still name a folder outside: a raw CDP
session that sets a download folder itself (`Browser.setDownloadBehavior`)
makes Chromium, which runs outside, write there; and Playwright's private
`browser._newContextForReuse` passes `recordVideo.dir` to the server where the
public `newContext` drops it. Both are deliberate acts, not habits; the sandbox
is not a wall against one (`agent-sandbox/CLAUDE.md`).

## The agent mark holds

Contexts are created through the script's own Playwright, whose patched client
(`patches/playwright-core@*.patch`) stamps `EQUIN_AGENT_BROWSER_MARK` on every
context it creates, connected browsers included; the harness adds its own
`markAgentContext` on top as before. Main still reads such a browser as an
agent's.

## Limits

- **One Playwright minor.** The browser is served by the launching backend's
  Playwright; a checkout on another minor (a Playwright upgrade task) is
  refused with both versions named. Run that work unsandboxed.
- **No persistent profile, no extension.** `launchPersistentChromium` has no
  outside path: the browser-extension probes fail inside the sandbox.
- **`video.path()` / `download.path()`** throw on a connected browser
  (Playwright); use `saveAs()`.
- **`--watch`** never applied to an agent, and does not here.
- **At most 8 leases per backend** (429 beyond); a lease is closed after 2 h
  whatever holds it.
- **Scheduling tier.** `./equin run` lifts an e2e script to the foreground,
  and a launched Chromium inherits it; an outside one runs at the backend's
  tier, which the script cannot read (`render-env` prints `unknown`).
- A lease that failed leaves its output log in `services/outside-browser/`, and
  a killed one its pid file and log. Each launch removes those older than a day
  whose process is gone (`machine/internal/sweep.ts`).

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: The outside browser's backend half: POST /api/agent-sandbox/outside-browsers starts one detached lease process outside the Agent Bash sandbox — a bundle of bin/lease.ts serving the installed Chromium as a Playwright browser server on loopback — for the sandboxed script that asked, which holds it through a Unix socket it listens on. At most 8 leases per backend; each ends with its script.
- Machine:
  - Uses: `infra/endpoints.implementMachine`
  - Register: `defineDaemon('agent-sandbox.outside-browser')`
  - Routes: `POST /api/agent-sandbox/outside-browsers`
- Core:
  - Uses:
    - `infra/endpoints.defineEndpoint`
    - `infra/endpoints.readEndpointResponse`
    - `infra/endpoints.sendEndpointRequest`
    - `infra/launcher/env-names.envName`
    - `infra/launcher/env-names.readEnv`
    - `infra/namespace.asNamespaceOrigin`
    - `packages/deadline.awakeTimeoutSignal`
    - `packages/deadline.withDeadline`
  - Exports (types):
    - `LeaseGreeting`
    - `OutsideBrowserDisplay`
    - `OutsideBrowserLease`
  - Exports (values):
    - `LeaseGreetingSchema`
    - `leaseOutsideBrowser`
    - `OutsideBrowserDisplaySchema`
    - `startOutsideBrowser`
- Cross-plugin:
  - Imported by:
    - `framework/tooling/e2e-harness`
    - `primitives/css/layout-harness`
- Exemptions:
  - Exempts itself from:
    - `boundaries/no-platform-api` — `core/internal/lease.ts` (sanctioned)
    - `endpoints/no-raw-web-fetch` — `core/internal/lease.ts` (sanctioned)

<!-- AUTOGENERATED:END -->
