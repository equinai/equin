import type { Check } from "@plugins/framework/plugins/tooling/core";
import { listCandidateSources } from "@plugins/framework/plugins/tooling/plugins/checks/core";

const RULE = "box-access:service-account";
const HELPER =
  "plugins/apps/plugins/deploy/plugins/box-access/core/internal/service-account.ts";

/** A system account being created: `useradd <flags>`, or `adduser --system`. */
const CREATES = /\buseradd\s+-|\badduser\s+(?:\S+\s+)*?--system\b/;

/**
 * No flaw: an installer is bash text run on another machine, so no type can
 * see what it creates. An account made by hand keeps its own service manager,
 * and each login then starts the machine's per-user services (ms-a2,
 * 2026-12-21: they took half of equin-inspect's 64 tasks).
 */
const serviceAccountCheck: Check = {
  id: RULE,
  inputKeyed: true,
  description:
    "an installer creates a box account only through `serviceAccountSh` (box-access/core), which gives it no service manager of its own",
  async run() {
    const offenders: string[] = [];
    for (const grepArg of ["useradd", "adduser"]) {
      const candidates = await listCandidateSources({
        grepArg,
        fixed: true,
        pathspecs: ["*.ts", "*.sh", "*.py"],
      });
      for (const { rel, src } of candidates) {
        if (rel === HELPER || rel.endsWith(".test.ts")) continue;
        if (rel.endsWith("box-access/check/index.ts")) continue;
        src.split("\n").forEach((text, i) => {
          if (text.includes(grepArg) && CREATES.test(text))
            offenders.push(`${rel}:${i + 1}:${text.trim()}`);
        });
      }
    }
    if (offenders.length === 0) return { ok: true };
    return {
      ok: false,
      message: `${offenders.length} account(s) created outside serviceAccountSh:\n    ${offenders.join("\n    ")}`,
      hint: "Use `serviceAccountSh({ name, home, shell, login })` from `@plugins/apps/plugins/deploy/plugins/box-access/core`.",
    };
  },
};

export default serviceAccountCheck;
