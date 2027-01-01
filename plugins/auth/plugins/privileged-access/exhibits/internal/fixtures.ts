import {
  conversationIdKind,
  taskIdKind,
} from "@plugins/tasks/plugins/task-ids/core";
import { privilegedGrantIdKind, type PrivilegedGrantRow } from "../../core";
import type { PermissionRead } from "../../web/internal/registry";

const MINUTE = 60_000;
const NOW = Date.now();

/** A fixture grant: a tier-3 box window unless `over` says otherwise. */
function grant(
  n: number,
  over: Partial<Omit<PrivilegedGrantRow, "$columns">>,
): PrivilegedGrantRow {
  return {
    $columns: {},
    id: privilegedGrantIdKind.parse(`pgr-179767642${n}-phqah${n}`),
    permission: "box.window",
    level: "signed",
    title: "Root on ms-a2",
    subject: "run commands as root on ms-a2 (tier 3)",
    scope: { server: "srv-ms-a2", serverName: "ms-a2", tier: 3 },
    signedScope: {
      server: "srv-ms-a2",
      tier: 3,
      taskId: "task-1797679894-ygpdz7",
    },
    conversationId: conversationIdKind.parse("conv-1797592350-knoy7t"),
    taskId: taskIdKind.parse("task-1797679894-ygpdz7"),
    reason: "Install pending updates, switch SSH to key-only",
    minutes: 90,
    uses: "window",
    verbatim: null,
    result: null,
    state: "requested",
    closeReason: null,
    requestedAt: new Date(NOW - 2 * MINUTE),
    decidedAt: null,
    expiresAt: null,
    closedAt: null,
    approval: null,
    denyNote: null,
    writes: 0,
    lastWriteAt: null,
    statement: null,
    approverCredentialId: null,
    ...over,
  };
}

export const BOX = grant(1, {});
export const GMAIL = grant(2, {
  permission: "account.write",
  title: "Live writes to google",
  subject:
    "write live to the real google account from att-1797679894-xoblcn (every write that copy makes, background jobs' too, each logged)",
  scope: { checkout: "att-1797679894-xoblcn", providerId: "google" },
  signedScope: { checkout: "att-1797679894-xoblcn", providerId: "google" },
  reason: "Archive 3 Inbox threads to check Done all reaches Gmail",
  minutes: 15,
});
export const MAIN_OPEN = grant(4, {
  permission: "main.write",
  title: "Write to main",
  subject: "change main",
  scope: {},
  signedScope: { conversationId: "conv-1797592350-knoy7t" },
  reason: "Re-run the failed backup job to confirm the fix",
  minutes: 10,
  state: "open",
  decidedAt: new Date(NOW - 4 * MINUTE),
  expiresAt: new Date(NOW + 6 * MINUTE),
  approval: "passkey",
  writes: 2,
});
export const BOX_OPEN = grant(5, {
  state: "open",
  decidedAt: new Date(NOW - 10 * MINUTE),
  expiresAt: new Date(NOW + 80 * MINUTE),
  approval: "passkey",
});
/** A click-approved permission that offers "Always allow". */
const COPY = {
  permission: "folder.write",
  level: "approved",
  title: "Write in ~/Downloads",
  subject: "write in ~/Downloads and every folder below it",
  scope: { path: "/home/user/Downloads" },
  signedScope: { path: "/home/user/Downloads" },
  reason: "Deliver the Q4 report and its spreadsheet",
  minutes: 60,
} as const;
export const APPROVED = grant(7, COPY);
export const APPROVED_OPEN = grant(8, {
  ...COPY,
  state: "open",
  decidedAt: new Date(NOW - 5 * MINUTE),
  expiresAt: new Date(NOW + 55 * MINUTE),
  approval: "click",
});
/** Answered "Always allow": closed, and never asked again. */
export const ALWAYS = grant(9, {
  ...COPY,
  state: "closed",
  closeReason: "always",
  decidedAt: new Date(NOW - 5 * MINUTE),
  closedAt: new Date(NOW - 5 * MINUTE),
  approval: "click",
});
/** Asked before the one-line cap: the line cuts it, the detail says it whole. */
export const LEGACY = grant(6, {
  state: "open",
  decidedAt: new Date(NOW - 10 * MINUTE),
  expiresAt: new Date(NOW + 80 * MINUTE),
  approval: "passkey",
  reason:
    "Finish the MS-A2 setup as root: install the 138 pending system updates, switch SSH to key-only logins, check the firewall rules, show the Windows entry in the boot menu, and save a backup of the disk-encryption header to your Mac. No TPM or encryption-key changes in this window.",
});

/** One command outside the sandbox: its whole text is what Touch ID signs. */
const RUN = {
  permission: "host.run",
  title: "Run a command",
  subject: "run a command outside its sandbox, as you",
  scope: {
    command:
      "chromium --version && xattr -d com.apple.quarantine \\\n  ~/Applications/Chromium.app",
    cwd: "/home/user/dev/equin",
  },
  signedScope: {},
  verbatim:
    "chromium --version && xattr -d com.apple.quarantine \\\n  ~/Applications/Chromium.app\n\n(in ~/dev/equin)",
  reason: "Let the test browser start: macOS quarantined its download",
  minutes: 10,
  uses: "once",
} as const;
export const RUN_ASKED = grant(3, RUN);
export const RUN_OPEN = grant(3, {
  ...RUN,
  state: "open",
  decidedAt: new Date(NOW - MINUTE),
  expiresAt: new Date(NOW + 9 * MINUTE),
  approval: "passkey",
});
export const RUN_DONE = grant(3, {
  ...RUN,
  state: "closed",
  closeReason: "used",
  decidedAt: new Date(NOW - MINUTE),
  closedAt: new Date(NOW),
  approval: "passkey",
  result:
    "The command ended with exit code 0.\nIts output:\nChromium 149.0.7812.0",
});
/** Processes the sandbox would not let it signal: a click. */
export const STOP_ASKED = grant(0, {
  permission: "process.stop",
  level: "approved",
  title: "Stop 2 processes",
  subject: "stop 2 processes on your Mac",
  scope: {},
  signedScope: {},
  verbatim:
    "85644, started 30 Dec 2026, 09:12:41, run by the agent of conv-1797592350-knoy7t\n  bun test --isolate plugins/packages/plugins/host-semaphore\n85645, started 30 Dec 2026, 09:12:41\n  sleep 86400",
  reason: "Left over from a stopped test run, each holding a CPU slot",
  minutes: 1,
  uses: "once",
});

/** What the registry answers for each fixture's permission. */
export function permissionOf(g: PrivilegedGrantRow): PermissionRead {
  const signed = g.level === "signed";
  const folder = g.permission === COPY.permission;
  return {
    kind: "declared",
    info: {
      id: g.permission,
      summary: g.title,
      declared: signed ? "signed" : "approved",
      raised: null,
      raisable: !signed,
      recorded:
        g.permission === "box.window"
          ? { elsewhere: "Every command, in the box's journal" }
          : g.uses === "once"
            ? { elsewhere: "What came of it, on this request" }
            : signed
              ? "writes"
              : null,
      clickWhileNoPasskey: g.permission === "main.write",
      always: folder,
      atNextStart: folder,
    },
  };
}
