import type { Exemptions } from "@plugins/framework/plugins/tooling/plugins/exempt/core";

export default [
  {
    rule: "worktree/no-raw-worktree-git",
    paths: ["."],
    kind: "sanctioned",
    reason:
      "The worktree plugin is the crash-safe replacement for the worktree-enumerating git commands: its claim's switch builds its argv in steps (adding --ignore-other-worktrees only after its own checked-out-elsewhere check), and it is where any future raw call belongs.",
  },
  {
    rule: "boundaries/no-platform-api",
    paths: [
      "server/internal/composition-namespace.ts",
      "server/internal/dep-store-pool.ts",
      "server/internal/install-checkout.ts",
      "server/internal/install-gate.ts",
      "server/internal/rename-pool.ts",
      "server/internal/spare-name.ts",
      "server/internal/spare.ts",
      "server/internal/spec.ts",
      "server/internal/tree-pool.ts",
      "server/internal/worktree-op.ts",
      "server/internal/worktree-op-marker.ts",
      "server/internal/worktree.ts",
    ],
    kind: "debt",
    task: "task-1792338443-riwqev",
    reason: "not yet split into server/ + machine/",
  },
  {
    rule: "user-path/no-unproven-claim",
    paths: ["server/internal/worktree.ts"],
    kind: "sanctioned",
    reason:
      "The main worktree — git's first `worktree list` entry, the checkout the app runs from (ensureMainWorktreeRoot). Every other listed path stays a plain string: git lists worktrees wherever their owner put them. And an external repository's root (externalRoot: a project a repo workspace runs in), claimed at that one boundary so the checkout routines typed over AppPath can run on it — they reach it only through git children and async fs, never a synchronous call.",
  },
  {
    rule: "user-path/no-unproven-claim",
    paths: ["server/internal/install-gate.ts"],
    kind: "sanctioned",
    reason:
      "An agent checkout this plugin made (`<main worktree>/.claude/worktrees/<attempt>`, setupWorktree's own path, or the same path a waiter derives for that attempt): the app owns it, and its admin dir is read to find the checkout's install gate.",
  },
  {
    rule: "blocking-fs/no-sync-fs",
    paths: ["server/internal/worktree-op-marker.ts"],
    kind: "sanctioned",
    reason:
      "The op marker's writer, called only by the op's own CLI process (./equin build / push / a direct op, and the op-status synthetic script) — never by a backend — and its release() runs in that process's process.on(\"exit\") handler, which cannot await. The readers a backend calls (worktree-op.ts) are async.",
  },
  {
    rule: "repo-walk-safety/no-adhoc-repo-listing",
    paths: ["server/internal/worktree.ts"],
    kind: "sanctioned",
    reason:
      "assertNoTrustFlags reads the index of ANOTHER checkout — a recycled tree about to become a new checkout — for its skip-worktree / assume-unchanged flags, once per checkout made; it is no listing of this checkout and runs in no check pass.",
  },
] satisfies Exemptions;
