import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  REPEAT_TO_PROCEED,
  runHook,
  type HookOutput,
  type UsedBypass,
} from "./runner";

// A workspace outside any repo: `rg foo ~` from it walks the home directory,
// which `search-scope` refuses — with `allowOnRepeat`.
// Under a segment `shared-tmp` reads as unique: where the temp root is under
// /tmp (inside the Agent Bash sandbox) a command run in a fixed-name folder
// there is refused, and bun's mkdtemp suffix has one letter case only.
const ROOT = mkdtempSync(join(tmpdir(), "guard-runner-"));
const WORK = join(ROOT, "work-Xy12Zq");
mkdirSync(WORK);
const used: string[] = [];
afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
  // informed-once's per-session state file.
  for (const s of used)
    for (const store of ["guard-informed-once", "guard-bypasses"])
      rmSync(join(tmpdir(), `${store}-${s}.json`), { force: true });
});

/** Every bypass the runner noted, in order: the fake of the hook's outbox sink. */
const noted: UsedBypass[] = [];
/** While true the sink cannot even be loaded (a checkout mid-edit). */
let sinkBroken = false;

/** A fresh session per test: the repeat memory is per session, in tmpdir. */
function newSession(): string {
  const s = `runner-test-${process.pid}-${Date.now()}-${used.length}`;
  used.push(s);
  return s;
}

function bash(
  session: string,
  command: string,
  extra: { description?: string; agent_id?: string } = {},
): Promise<HookOutput | null> {
  const { description, agent_id } = extra;
  return runHook(
    {
      tool_name: "Bash",
      tool_input: { command, ...(description ? { description } : {}) },
      cwd: WORK,
      session_id: session,
      ...(agent_id ? { agent_id, agent_type: "general-purpose" } : {}),
    },
    {
      writableDataDirs: [],
      workspaceRoot: WORK,
      scratchDir: null,
      launchPlaces: null,
      // No guard crashes here; one that did must not file a real report.
      crashSink: () =>
        Promise.reject(new Error("no guard crashes in this test")),
      bypassSink: async () => {
        if (sinkBroken) throw new Error("the sink's module does not load");
        return {
          async note(bypass) {
            noted.push(bypass);
            return { recorded: true };
          },
        };
      },
    },
  );
}

function denial(out: HookOutput | null): string | null {
  const specific = out?.hookSpecificOutput as
    | { permissionDecision?: string; permissionDecisionReason?: string }
    | undefined;
  return specific?.permissionDecision === "deny"
    ? (specific.permissionDecisionReason ?? "")
    : null;
}

describe("an allowOnRepeat denial (search-scope)", () => {
  test("the first call is refused, saying how to proceed", async () => {
    const reason = denial(await bash(newSession(), "rg foo ~"));
    expect(reason).toContain("would walk");
    expect(reason).toContain(REPEAT_TO_PROCEED);
    // The "STOP, do not work around" epilogue would contradict it.
    expect(reason).not.toContain("STOP immediately");
  });

  test("the identical repeat goes through", async () => {
    const s = newSession();
    expect(denial(await bash(s, "rg foo ~"))).not.toBeNull();
    expect(denial(await bash(s, "rg foo ~"))).toBeNull();
  });

  test("a new description is still the same call", async () => {
    const s = newSession();
    expect(
      denial(await bash(s, "rg foo ~", { description: "a" })),
    ).not.toBeNull();
    expect(denial(await bash(s, "rg foo ~", { description: "b" }))).toBeNull();
  });

  test("a changed call is judged afresh", async () => {
    const s = newSession();
    expect(denial(await bash(s, "rg foo ~"))).not.toBeNull();
    expect(denial(await bash(s, "rg bar ~"))).not.toBeNull();
  });

  test("another agent of the session has not been warned", async () => {
    const s = newSession();
    expect(denial(await bash(s, "rg foo ~"))).not.toBeNull();
    expect(
      denial(await bash(s, "rg foo ~", { agent_id: "sub-1" })),
    ).not.toBeNull();
  });

  test("another session has not been warned", async () => {
    expect(denial(await bash(newSession(), "rg foo ~"))).not.toBeNull();
    expect(denial(await bash(newSession(), "rg foo ~"))).not.toBeNull();
  });
});

describe("a guard bypass (postgres, a hard denial)", () => {
  const REASON = "--reason 'read-only listing of the throwaway test cluster'";
  /** The bypass id the denial printed. */
  function idOf(reason: string | null): string {
    const m = /guard bypass (\S+#\S+) --reason/.exec(reason ?? "");
    if (!m) throw new Error(`no bypass id in: ${reason}`);
    return m[1]!;
  }

  test("every hard denial names the bypass command for that exact call", async () => {
    const reason = denial(await bash(newSession(), "psql -l"));
    expect(idOf(reason)).toStartWith("postgres#");
    expect(reason).toContain("as its OWN tool call");
  });

  test("a warning (allowOnRepeat) offers the repeat, not a bypass", async () => {
    const reason = denial(await bash(newSession(), "rg foo ~"));
    expect(reason).not.toContain("guard bypass");
  });

  test("bypassed once: the retry passes, the next one is refused again", async () => {
    const s = newSession();
    const id = idOf(denial(await bash(s, "psql -l")));
    expect(
      denial(await bash(s, `./equin guard bypass ${id} ${REASON}`)),
    ).toBeNull();
    const retry = await bash(s, "psql -l");
    expect(denial(retry)).toBeNull();
    expect(JSON.stringify(retry)).toContain("was bypassed for this call");
    expect(denial(await bash(s, "psql -l"))).not.toBeNull();
  });

  test("a used bypass is noted once, with its reason and the call it let through", async () => {
    const s = newSession();
    const id = idOf(denial(await bash(s, "psql -l")));
    await bash(s, `./equin guard bypass ${id} ${REASON}`);
    // Asked for, not used yet: nothing to note.
    expect(noted.filter((n) => n.sessionId === s)).toEqual([]);
    await bash(s, "psql -l");
    await bash(s, "psql -l");
    expect(noted.filter((n) => n.sessionId === s)).toEqual([
      {
        guard: "postgres",
        id,
        reason: expect.stringContaining("read-only"),
        tool: "Bash",
        input: { command: "psql -l" },
        cwd: WORK,
        sessionId: s,
        agentId: null,
      },
    ]);
  });

  test("a sink that cannot load does not refuse the call: the bypass stands, said unrecorded", async () => {
    const s = newSession();
    const id = idOf(denial(await bash(s, "psql -l")));
    await bash(s, `./equin guard bypass ${id} ${REASON}`);
    sinkBroken = true;
    try {
      const retry = await bash(s, "psql -l");
      expect(denial(retry)).toBeNull();
      expect(JSON.stringify(retry)).toContain(
        "could not be recorded for the user (the sink's module does not load)",
      );
    } finally {
      sinkBroken = false;
    }
    // Used up all the same.
    expect(denial(await bash(s, "psql -l"))).not.toBeNull();
  });

  test("a bypass asked for a call never made is not noted", async () => {
    const s = newSession();
    const id = idOf(denial(await bash(s, "psql -l")));
    await bash(s, `./equin guard bypass ${id} ${REASON}`);
    await bash(s, "psql -c 'select 1'");
    expect(noted.filter((n) => n.sessionId === s)).toEqual([]);
  });

  test("covers only the call it names", async () => {
    const s = newSession();
    const id = idOf(denial(await bash(s, "psql -l")));
    await bash(s, `./equin guard bypass ${id} ${REASON}`);
    expect(denial(await bash(s, "psql -c 'select 1'"))).not.toBeNull();
  });

  test("covers only the agent that asked", async () => {
    const s = newSession();
    const id = idOf(denial(await bash(s, "psql -l")));
    await bash(s, `./equin guard bypass ${id} ${REASON}`);
    expect(
      denial(await bash(s, "psql -l", { agent_id: "sub-1" })),
    ).not.toBeNull();
  });

  test("refuses a bypass without a real reason", async () => {
    const s = newSession();
    const id = idOf(denial(await bash(s, "psql -l")));
    expect(
      denial(await bash(s, `./equin guard bypass ${id} --reason ok`)),
    ).toContain("--reason must say why");
    expect(denial(await bash(s, "psql -l"))).not.toBeNull();
  });

  test("refuses a bypass chained with other commands", async () => {
    const s = newSession();
    const id = idOf(denial(await bash(s, "psql -l")));
    expect(
      denial(await bash(s, `./equin guard bypass ${id} ${REASON} && psql -l`)),
    ).toContain("as its own tool call");
    expect(denial(await bash(s, "psql -l"))).not.toBeNull();
  });
});

describe("a foreground build backgrounded by background-ops", () => {
  test("runs backgrounded, at the 2 h ceiling, with that limit's deadline", async () => {
    const out = await bash(newSession(), "./equin build 2>&1");
    const specific = out?.hookSpecificOutput as
      | { updatedInput?: Record<string, unknown>; additionalContext?: string }
      | undefined;
    // background-timeout judges the rewritten input, so it raises the timeout;
    // call-deadline then exports the deadline of that limit.
    expect(specific?.updatedInput?.run_in_background).toBe(true);
    expect(specific?.updatedInput?.timeout).toBe(7_200_000);
    expect(specific?.updatedInput?.command).toMatch(
      /^export EQUIN_CALL_DEADLINE=\d+; \.\/equin build 2>&1$/,
    );
    expect(specific?.additionalContext).toContain("END YOUR TURN");
  });

  test("a tail of its output keeps the op's exit status (pipefail still applies)", async () => {
    const out = await bash(newSession(), "./equin push -m x 2>&1 | tail -15");
    const specific = out?.hookSpecificOutput as
      { updatedInput?: Record<string, unknown> } | undefined;
    expect(specific?.updatedInput?.run_in_background).toBe(true);
    expect(specific?.updatedInput?.command).toMatch(
      /^export EQUIN_CALL_DEADLINE=\d+; set -o pipefail; \.\/equin push -m x 2>&1 \| tail -15$/,
    );
  });

  test("a compound form is still refused", async () => {
    const reason = denial(await bash(newSession(), "./equin build | head -15"));
    expect(reason).toContain("run_in_background");
  });
});
