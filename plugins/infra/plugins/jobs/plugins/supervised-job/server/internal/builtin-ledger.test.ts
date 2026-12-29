/**
 * The built-in ledger: kind-id derivation, the failure-policy table, and the
 * claim lock against a real Postgres seeded with the real migration chain.
 *
 * Run: `./equin test plugins/infra/plugins/jobs/plugins/supervised-job`
 * (the DB half requires the running embedded cluster — `./equin build`
 * first, which is also what generates the `supervised_job_runs` migration).
 */
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
} from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import type { AppPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import { worktreeArtifacts } from "@plugins/infra/plugins/paths/core";
import { runtimeNamespace } from "@plugins/infra/plugins/runtime-identity/core";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
  isNonRetryableError,
  NonRetryableError,
} from "@plugins/infra/plugins/jobs/server";
import { crashFieldsOf } from "@plugins/packages/plugins/error-subject/core";
import { type TestDb } from "@plugins/database/plugins/db-test-fixture/server/testing";
import { createMigratedTestDb } from "@plugins/database/plugins/db-test-fixture/plugins/migrated/server/testing";
import type { LogChannel } from "@plugins/primitives/plugins/log-channels/server";
import {
  HARD_KILL_EXIT_CODE,
  SUPERVISED_EXIT_TEMPFAIL,
  type RunTerminal,
} from "../../core";
import {
  applyFailurePolicy,
  builtinKindIdFor,
  builtinLedgerFor,
  isInflightViolation,
  JOB_WIDE_LOCK_KEY,
  readRecordedFailure,
  recordRunError,
} from "./builtin-ledger";
import { cancelSupervisedJobByLock } from "./cancel";
import { closeRunsOfRemovedJobs } from "./orphan-rows";
import { latestSupervisedRun, openSupervisedRuns } from "./latest-run";
import {
  defineSupervisedJob,
  endAttempt,
  type SupervisedJobEndedMeta,
} from "./define-supervised-job";
import { _supervisedJobRuns } from "./tables";

const ended = (
  exitCode: number,
  signalCode: string | null = null,
): RunTerminal => ({
  exitCode,
  signalCode,
  finishedAt: new Date("2026-09-16T00:00:00Z"),
});

describe("builtinKindIdFor", () => {
  test("strips separators and lowercases", () => {
    expect(builtinKindIdFor("database.fork")).toBe("databasefork");
    expect(builtinKindIdFor("worktree-cleanup.reap-stale")).toBe(
      "worktreecleanupreapstale",
    );
  });

  test("a name that cannot become a kind id throws", () => {
    expect(() => builtinKindIdFor("1password.sync")).toThrow(/invalid kind id/);
    expect(() => builtinKindIdFor("..")).toThrow(/invalid kind id/);
  });

  test("defineSupervisedJob derives the kind id for a job with no ledger", () => {
    const job = defineSupervisedJob({
      name: "supervised-job.test.derived-kind",
      description: "Test job.",
      activity: { title: "Test the job", doing: "Testing" },
      acrossSwitch: { finish: "test work stays valid on any commit" },
      input: z.object({}),
      channel: { publishAll: () => {} } as unknown as LogChannel,
      argv: () => ({ argv: ["true"] }),
    });
    expect(job.kind.id).toBe("supervisedjobtestderivedkind");
  });
});

describe("isInflightViolation", () => {
  test("only a 23505 on the in-flight index counts", () => {
    expect(
      isInflightViolation({
        code: "23505",
        constraint: "supervised_job_runs_inflight_uniq",
      }),
    ).toBe(true);
    expect(
      isInflightViolation({
        code: "23505",
        constraint: "supervised_job_runs_pkey",
      }),
    ).toBe(false);
    expect(isInflightViolation({ code: "23503" })).toBe(false);
    expect(isInflightViolation(null)).toBe(false);
  });
});

describe("applyFailurePolicy", () => {
  const base = {
    jobName: "database.fork",
    runId: "r1",
    runAttempts: 3,
  };

  function thrown(fn: () => unknown): Error {
    try {
      fn();
    } catch (err) {
      return err as Error;
    }
    throw new Error("expected a throw");
  }

  test("exit 0 is done, whatever the attempt", () => {
    expect(
      applyFailurePolicy({
        ...base,
        terminal: ended(0),
        attempt: 3,
        failure: null,
      }),
    ).toBe("done");
  });

  test("an exit the job declared a verdict is done on the last attempt, a signal never is", () => {
    const failure = { errorMessage: null, retryable: null, cancelled: false };
    expect(
      applyFailurePolicy({
        ...base,
        terminal: ended(2),
        attempt: 3,
        verdictExits: [2],
        failure,
      }),
    ).toBe("done");
    expect(
      thrown(() =>
        applyFailurePolicy({
          ...base,
          terminal: ended(1),
          attempt: 3,
          verdictExits: [2],
          failure,
        }),
      ).message,
    ).toContain("exited 1");
    expect(
      thrown(() =>
        applyFailurePolicy({
          ...base,
          terminal: { ...ended(2), signalCode: "SIGINT" },
          attempt: 3,
          verdictExits: [2],
          failure,
        }),
      ),
    ).toBeInstanceOf(Error);
  });

  test("a dead-letter's subject is how the run ended, so two causes are two report rows", () => {
    const failure = { errorMessage: "boom", retryable: null, cancelled: false };
    const subjectOf = (terminal: RunTerminal) =>
      crashFieldsOf(
        thrown(() =>
          applyFailurePolicy({ ...base, terminal, attempt: 3, failure }),
        ),
      ).scope;
    expect(subjectOf(ended(1))).toBe("exit 1");
    expect(subjectOf(ended(79))).toBe("exit 79");
    expect(subjectOf(ended(143, "TERM"))).toBe("killed by TERM");
  });

  test("a retryable failure before the last attempt retries — and again on replay", () => {
    const args = {
      ...base,
      terminal: ended(1),
      attempt: 1,
      failure: {
        errorMessage: "ECONNRESET",
        retryable: true,
        cancelled: false,
      },
    };
    expect(applyFailurePolicy(args)).toBe("retry");
    expect(applyFailurePolicy(args)).toBe("retry");
  });

  test("a hard kill records nothing and stays retryable", () => {
    expect(
      applyFailurePolicy({
        ...base,
        terminal: ended(HARD_KILL_EXIT_CODE),
        attempt: 2,
        failure: { errorMessage: null, retryable: null, cancelled: false },
      }),
    ).toBe("retry");
  });

  test("a non-retryable failure dead-letters at once, naming the recorded error", () => {
    const err = thrown(() =>
      applyFailurePolicy({
        ...base,
        terminal: ended(1),
        attempt: 1,
        failure: {
          errorMessage: "plan refused",
          retryable: false,
          cancelled: false,
        },
      }),
    );
    expect(isNonRetryableError(err)).toBe(true);
    expect(err.message).toContain("database.fork");
    expect(err.message).toContain("r1");
    expect(err.message).toContain("exited 1");
    expect(err.message).toContain("plan refused");
  });

  test("a cancelled run is done on any attempt — no retry, no dead-letter", () => {
    for (const attempt of [1, 3]) {
      expect(
        applyFailurePolicy({
          ...base,
          terminal: ended(143, "TERM"),
          attempt,
          failure: { errorMessage: null, retryable: null, cancelled: true },
        }),
      ).toBe("done");
    }
  });

  test("a run cut by sleep twice is done, but its exit code alone excuses nothing", () => {
    const cut = {
      ...base,
      terminal: ended(81),
      attempt: 3,
      failure: { errorMessage: "timeout", retryable: null, cancelled: false },
    };
    expect(applyFailurePolicy({ ...cut, sleptThrough: true })).toBe("done");
    expect(thrown(() => applyFailurePolicy(cut)).message).toContain(
      "exited 81",
    );
  });

  test("a TERM with no cancel stamp (a reboot) stays a retryable failure", () => {
    expect(
      applyFailurePolicy({
        ...base,
        terminal: ended(143, "TERM"),
        attempt: 1,
        failure: { errorMessage: null, retryable: null, cancelled: false },
      }),
    ).toBe("retry");
  });

  test("the last attempt dead-letters; with nothing recorded it points at the transcript", () => {
    const err = thrown(() =>
      applyFailurePolicy({
        ...base,
        terminal: ended(143, "TERM"),
        attempt: 3,
        failure: { errorMessage: null, retryable: null, cancelled: false },
      }),
    );
    expect(err).toBeInstanceOf(NonRetryableError);
    expect(err.message).toContain("killed by TERM");
    expect(err.message).toContain(
      "killed or crashed before recording an error — see the transcript",
    );
  });

  test("an EX_TEMPFAIL exit with nothing recorded says the database was full", () => {
    const err = thrown(() =>
      applyFailurePolicy({
        ...base,
        terminal: ended(SUPERVISED_EXIT_TEMPFAIL),
        attempt: 3,
        failure: { errorMessage: null, retryable: null, cancelled: false },
      }),
    );
    expect(err).toBeInstanceOf(NonRetryableError);
    expect(err.message).toContain("exited 75");
    expect(err.message).toContain("the database refused its connection");
    expect(err.message).not.toContain("killed or crashed");
  });
});

describe("endAttempt", () => {
  type Meta = SupervisedJobEndedMeta<{ target: string }>;

  function end(opts: {
    builtin: boolean;
    terminal: RunTerminal;
    cancelled: boolean;
    seen: Meta[];
  }) {
    return endAttempt({
      jobName: "t.end",
      builtin: opts.builtin,
      runAttempts: 3,
      readFailure: () =>
        Promise.resolve({
          errorMessage: null,
          retryable: null,
          cancelled: opts.cancelled,
        }),
      onEnded: (_runId, _terminal, meta) => {
        opts.seen.push(meta);
        return Promise.resolve();
      },
      runId: "r1",
      terminal: opts.terminal,
      attempt: 1,
      input: { target: "a" },
    });
  }

  test("a cancelled built-in run closes as done, and onEnded sees cancelled", async () => {
    const seen: Meta[] = [];
    expect(
      await end({
        builtin: true,
        terminal: ended(143, "TERM"),
        cancelled: true,
        seen,
      }),
    ).toBe("done");
    expect(seen).toEqual([
      { input: { target: "a" }, attempt: 1, cancelled: true },
    ]);
  });

  test("an unstamped TERM retries, and onEnded sees cancelled: false", async () => {
    const seen: Meta[] = [];
    expect(
      await end({
        builtin: true,
        terminal: ended(143, "TERM"),
        cancelled: false,
        seen,
      }),
    ).toBe("retry");
    expect(seen.map((m) => m.cancelled)).toEqual([false]);
  });

  test("a success is never cancelled, even when the stamp landed first", async () => {
    const seen: Meta[] = [];
    expect(
      await end({ builtin: true, terminal: ended(0), cancelled: true, seen }),
    ).toBe("done");
    expect(seen.map((m) => m.cancelled)).toEqual([false]);
  });

  test("an own ledger decides by exit code alone", async () => {
    const seen: Meta[] = [];
    expect(
      await end({
        builtin: false,
        terminal: ended(143, "TERM"),
        cancelled: true,
        seen,
      }),
    ).toBe("retry");
    expect(seen.map((m) => m.cancelled)).toEqual([false]);
  });
});

describe("cancelSupervisedJobByLock", () => {
  const channel = { publishAll: () => {} } as unknown as LogChannel;

  test("a job with an own ledger throws", async () => {
    const own = defineSupervisedJob({
      name: "supervised-job.test.ownledger",
      description: "Test job.",
      acrossSwitch: { finish: "test work stays valid on any commit" },
      input: z.object({}),
      channel,
      argv: () => ({ argv: ["true"] }),
      ledger: {
        kindId: "supervisedjobtestownledger",
        claim: () => Promise.resolve(null),
        listUnfinished: () => Promise.resolve([]),
        setPid: () => Promise.resolve(),
        closeRow: () => Promise.resolve(),
      },
    });
    await expect(cancelSupervisedJobByLock(own, {})).rejects.toThrow(
      "single-child built-in-ledger",
    );
    await expect(latestSupervisedRun(own, {})).rejects.toThrow(
      "single-child built-in-ledger",
    );
  });
});

describe("the built-in ledger (real DB)", () => {
  let t: TestDb;
  const transcripts: string[] = [];

  afterEach(async () => {
    for (const path of transcripts.splice(0)) rmSync(path, { force: true });
    await t.db.execute(sql`DELETE FROM supervised_job_runs`);
  });

  beforeAll(async () => {
    t = await createMigratedTestDb({ prefix: "supervised_job_runs_test" });
  });

  afterAll(async () => {
    await t.drop();
  });

  test("the claim is a lock per (job, key), released by closeRow", async () => {
    const ledger = builtinLedgerFor("t.lock", t.db);
    const meta = { attempt: 1, workflowRunId: "wf", words: null };

    const a = await ledger.claim({ ...meta, lockKey: "target-a" });
    if (a === null) throw new Error("the first claim must win");
    expect(await ledger.claim({ ...meta, lockKey: "target-a" })).toBeNull();
    // Another key, and the same key under another job, are independent.
    expect(await ledger.claim({ ...meta, lockKey: "target-b" })).not.toBeNull();
    expect(
      await builtinLedgerFor("t.other", t.db).claim({
        ...meta,
        lockKey: "target-a",
      }),
    ).not.toBeNull();

    expect((await ledger.listUnfinished()).map((r) => r.runId)).toContain(a);
    await ledger.closeRow(a, ended(0));
    // Idempotent and first-writer-wins.
    await ledger.closeRow(a, ended(9));
    const [row] = await t.db
      .select()
      .from(_supervisedJobRuns)
      .where(eq(_supervisedJobRuns.id, a));
    expect(row?.exitCode).toBe(0);
    expect((await ledger.listUnfinished()).map((r) => r.runId)).not.toContain(
      a,
    );

    expect(await ledger.claim({ ...meta, lockKey: "target-a" })).not.toBeNull();
  });

  test("the claim copies the run's words onto its row", async () => {
    const ledger = builtinLedgerFor("t.words", t.db);
    const meta = { attempt: 1, workflowRunId: "wf" };
    const said = await ledger.claim({
      ...meta,
      lockKey: "said",
      words: { title: "Copy the database", doing: "Copying" },
    });
    const unsaid = await ledger.claim({
      ...meta,
      lockKey: "unsaid",
      words: null,
    });
    const rows = await t.db
      .select({
        id: _supervisedJobRuns.id,
        title: _supervisedJobRuns.title,
        doing: _supervisedJobRuns.doing,
      })
      .from(_supervisedJobRuns);
    expect(rows).toContainEqual({
      id: said!,
      title: "Copy the database",
      doing: "Copying",
    });
    expect(rows).toContainEqual({ id: unsaid!, title: null, doing: null });
  });

  test("a run whose job is gone is closed once its child ended", async () => {
    const meta = { attempt: 1, workflowRunId: "wf", words: null };
    const claim = (job: string) =>
      builtinLedgerFor(job, t.db).claim({ ...meta, lockKey: "k" });
    // Registered: the reconciler's to close, not this pass's.
    const job = defineSupervisedJob({
      name: "supervised-job.test.still-here",
      description: "Test job.",
      activity: { title: "Test the job", doing: "Testing" },
      acrossSwitch: { finish: "test work stays valid on any commit" },
      input: z.object({}),
      channel: { publishAll: () => {} } as unknown as LogChannel,
      argv: () => ({ argv: ["true"] }),
    });
    await job.kind.register();
    const kept = await claim("supervised-job.test.still-here");
    // Removed, its child dead (no pid) — and one whose child still runs
    // (its process group is live).
    const dead = await claim("supervised-job.test.removed");
    const running = await claim("supervised-job.test.removed-running");
    await t.db.execute(
      sql`UPDATE supervised_job_runs SET pid = NULL WHERE id IN (${dead}, ${kept})`,
    );
    const child = Bun.spawn(["sleep", "30"], { detached: true });
    try {
      await t.db.execute(
        sql`UPDATE supervised_job_runs SET pid = ${child.pid} WHERE id = ${running}`,
      );
      expect(await closeRunsOfRemovedJobs(t.db)).toEqual([dead!]);
    } finally {
      child.kill("SIGKILL");
      await child.exited;
    }
  });

  test("a removed job's malformed exit marker costs that run alone", async () => {
    const REMOVED = "supervised-job.test.removed-corrupt";
    const claim = async (lockKey: string): Promise<string> => {
      const id = await builtinLedgerFor(REMOVED, t.db).claim({
        attempt: 1,
        workflowRunId: "wf",
        words: null,
        lockKey,
      });
      if (id === null) throw new Error("the claim must win");
      return id;
    };
    const corrupt = await claim("corrupt");
    const good = await claim("good");
    await t.db.execute(
      sql`UPDATE supervised_job_runs SET pid = NULL WHERE id IN (${corrupt}, ${good})`,
    );
    const marker = worktreeArtifacts.runTerminal(
      runtimeNamespace(),
      builtinKindIdFor(REMOVED),
      corrupt,
    );
    mkdirSync(worktreeArtifacts.runsDir(runtimeNamespace()), {
      recursive: true,
    });
    writeFileSync(marker, "not a marker");
    try {
      const closed = await closeRunsOfRemovedJobs(t.db);
      expect(closed).toContain(good);
      expect(closed).not.toContain(corrupt);
    } finally {
      rmSync(marker, { force: true });
    }
  });

  test("a job with no lock is named by the job-wide lock", async () => {
    const unlocked = defineSupervisedJob({
      name: "supervised-job.test.unlocked",
      description: "Test job.",
      activity: { title: "Test the job", doing: "Testing" },
      acrossSwitch: { finish: "test work stays valid on any commit" },
      input: z.object({}),
      channel: { publishAll: () => {} } as unknown as LogChannel,
      argv: () => ({ argv: ["true"] }),
    });
    expect(await latestSupervisedRun(unlocked, {}, t.db)).toBeNull();
    const runId = await builtinLedgerFor(
      "supervised-job.test.unlocked",
      t.db,
    ).claim({
      attempt: 1,
      workflowRunId: "wf",
      words: null,
      lockKey: JOB_WIDE_LOCK_KEY,
    });
    expect((await latestSupervisedRun(unlocked, {}, t.db))?.id).toBe(runId!);
  });

  test("a failed run that recorded no error gets its transcript's end", async () => {
    const ledger = builtinLedgerFor("t.silent", t.db);
    const claim = async (lockKey: string): Promise<string> => {
      const id = await ledger.claim({
        attempt: 1,
        workflowRunId: "wf",
        words: null,
        lockKey,
      });
      if (id === null) throw new Error("the claim must win");
      return id;
    };
    const transcript = (runId: string): AppPath => {
      const path = worktreeArtifacts.runTranscript(
        runtimeNamespace(),
        builtinKindIdFor("t.silent"),
        runId,
      );
      transcripts.push(path);
      return path;
    };
    const errorOf = async (runId: string): Promise<string | null> =>
      (await readRecordedFailure(runId, t.db)).errorMessage;

    // A boot crash: the child died before its body's catch could record.
    const crashed = await claim("crashed");
    mkdirSync(worktreeArtifacts.runsDir(runtimeNamespace()), {
      recursive: true,
    });
    writeFileSync(
      transcript(crashed),
      '[exec] failed\nerror: [fs-wait] already records as "cli"\n',
    );
    await ledger.closeRow(crashed, ended(1));
    expect(await errorOf(crashed)).toBe(
      `recorded no error; its transcript (${transcript(crashed)}) ends:\n` +
        '[exec] failed\nerror: [fs-wait] already records as "cli"',
    );

    // An `./equin` child records its uncaught exception in its run's error
    // file: that, message first, beats a transcript ending in stack frames.
    const thrown = await claim("thrown");
    writeFileSync(
      transcript(thrown),
      "  at frame (a.ts:1:1)\n  at frame (b.ts:2:2)\n",
    );
    const errorFile = worktreeArtifacts.runError(
      runtimeNamespace(),
      builtinKindIdFor("t.silent"),
      thrown,
    );
    transcripts.push(errorFile);
    writeFileSync(
      errorFile,
      "Error: x.ts changed on disk\n  at frame (a.ts:1:1)\n",
    );
    await ledger.closeRow(thrown, ended(1));
    expect(await errorOf(thrown)).toBe(
      "Error: x.ts changed on disk\n  at frame (a.ts:1:1)\n" +
        `(its transcript: ${transcript(thrown)})`,
    );

    // The child's own error wins; a success records none; a lost transcript
    // is named as such.
    const recorded = await claim("recorded");
    await recordRunError(recorded, new Error("bad plan"), t.db);
    await ledger.closeRow(recorded, ended(1));
    expect(await errorOf(recorded)).toBe("bad plan");

    const ok = await claim("ok");
    await ledger.closeRow(ok, ended(0));
    expect(await errorOf(ok)).toBeNull();

    const gone = await claim("gone");
    await ledger.closeRow(gone, ended(-1));
    expect(await errorOf(gone)).toBe(
      `recorded no error and has no transcript at ${transcript(gone)}`,
    );

    // A cancelled run was stopped, not failed: it keeps no error.
    const cancelled = await claim("cancelled");
    await ledger.markCancelled("cancelled");
    await ledger.closeRow(cancelled, ended(143, "TERM"));
    expect(await errorOf(cancelled)).toBeNull();
  });

  test("no lock means one run of the job at a time", async () => {
    const ledger = builtinLedgerFor("t.joblock", t.db);
    const meta = {
      attempt: 1,
      workflowRunId: "wf",
      words: null,
      lockKey: JOB_WIDE_LOCK_KEY,
    };
    expect(await ledger.claim(meta)).not.toBeNull();
    expect(await ledger.claim(meta)).toBeNull();
  });

  test("the child's recorded error is what the policy reads back", async () => {
    const ledger = builtinLedgerFor("t.error", t.db);
    const runId = await ledger.claim({
      attempt: 1,
      workflowRunId: "wf",
      words: null,
      lockKey: JOB_WIDE_LOCK_KEY,
    });
    if (runId === null) throw new Error("the claim must win");
    await recordRunError(runId, new NonRetryableError("bad plan"), t.db);
    expect(await readRecordedFailure(runId, t.db)).toEqual({
      errorMessage: "bad plan",
      retryable: false,
      cancelled: false,
    });
    await t.db.execute(sql`DELETE FROM supervised_job_runs`);
  });

  test("markCancelled stamps the open run holding the lock, and only it", async () => {
    const ledger = builtinLedgerFor("t.cancel", t.db);
    const meta = { attempt: 1, workflowRunId: "wf", words: null };
    const a = await ledger.claim({ ...meta, lockKey: "song-a" });
    const b = await ledger.claim({ ...meta, lockKey: "song-b" });
    if (a === null || b === null) throw new Error("the claims must win");

    expect(await ledger.markCancelled("song-a")).toBe(a);
    expect((await readRecordedFailure(a, t.db)).cancelled).toBe(true);
    expect((await readRecordedFailure(b, t.db)).cancelled).toBe(false);

    // Closed, the run no longer holds the lock: nothing to cancel.
    await ledger.closeRow(a, ended(143, "TERM"));
    expect(await ledger.markCancelled("song-a")).toBeNull();
    // Another job's run under the same key is not this job's.
    expect(
      await builtinLedgerFor("t.cancel.other", t.db).markCancelled("song-b"),
    ).toBeNull();
    await t.db.execute(sql`DELETE FROM supervised_job_runs`);
  });

  test("markCancelledStartedBefore stamps this job's open runs claimed before the instant, and only them", async () => {
    const ledger = builtinLedgerFor("t.across", t.db);
    const meta = { attempt: 1, workflowRunId: "wf", words: null };
    const old = await ledger.claim({ ...meta, lockKey: "old" });
    const done = await ledger.claim({ ...meta, lockKey: "done" });
    const other = await builtinLedgerFor("t.across.other", t.db).claim({
      ...meta,
      lockKey: "old",
    });
    if (old === null || done === null || other === null)
      throw new Error("the claims must win");
    await ledger.closeRow(done, ended(0, null));
    // The boot instant: every row above was claimed before it.
    const [row] = (
      await t.db.execute<{ now: string }>(sql`SELECT now()::text AS now`)
    ).rows;
    if (row === undefined) throw new Error("now() answered no row");
    const boot = new Date(new Date(row.now).getTime() + 1);
    const fresh = await ledger.claim({ ...meta, lockKey: "fresh" });
    if (fresh === null) throw new Error("the claim must win");
    // Claimed after the instant: pushed past it, as a run of the new backend.
    await t.db.execute(
      sql`UPDATE supervised_job_runs SET started_at = ${new Date(boot.getTime() + 60_000).toISOString()}::timestamptz WHERE id = ${fresh}`,
    );

    expect(await ledger.markCancelledStartedBefore(boot)).toEqual([old]);
    expect((await readRecordedFailure(old, t.db)).cancelled).toBe(true);
    expect((await readRecordedFailure(fresh, t.db)).cancelled).toBe(false);
    expect((await readRecordedFailure(other, t.db)).cancelled).toBe(false);
    await t.db.execute(sql`DELETE FROM supervised_job_runs`);
  });

  test("cancelSupervisedJobByLock with no open run answers not-running", async () => {
    const job = defineSupervisedJob({
      name: "supervised-job.test.locked",
      description: "Test job.",
      activity: { title: "Test the job", doing: "Testing" },
      acrossSwitch: { finish: "test work stays valid on any commit" },
      input: z.object({ song: z.string() }),
      channel: { publishAll: () => {} } as unknown as LogChannel,
      lock: (input) => input.song,
      argv: () => ({ argv: ["true"] }),
    });
    expect(
      await cancelSupervisedJobByLock(job, { song: "nobody" }, t.db),
    ).toEqual({ kind: "not-running" });
  });

  test("latestSupervisedRun reads the newest run under the job's lock", async () => {
    const job = defineSupervisedJob({
      name: "supervised-job.test.latest",
      description: "Test job.",
      activity: { title: "Test the job", doing: "Testing" },
      acrossSwitch: { finish: "test work stays valid on any commit" },
      input: z.object({ target: z.string() }),
      channel: { publishAll: () => {} } as unknown as LogChannel,
      lock: (input) => input.target,
      argv: () => ({ argv: ["true"] }),
    });
    const ledger = builtinLedgerFor("supervised-job.test.latest", t.db);
    const meta = { attempt: 1, workflowRunId: "wf", words: null };
    expect(await latestSupervisedRun(job, { target: "a" }, t.db)).toBeNull();

    const first = await ledger.claim({ ...meta, lockKey: "a" });
    if (first === null) throw new Error("the claim must win");
    expect(await latestSupervisedRun(job, { target: "a" }, t.db)).toMatchObject(
      { id: first, open: true, exitCode: null, errorMessage: null },
    );
    await recordRunError(first, new Error("checkout failed"), t.db);
    await ledger.closeRow(first, ended(1));
    expect(await latestSupervisedRun(job, { target: "a" }, t.db)).toMatchObject(
      { id: first, open: false, exitCode: 1, errorMessage: "checkout failed" },
    );

    // A later run under the same key is the newest; another key's is not.
    const second = await ledger.claim({ ...meta, lockKey: "a" });
    if (second === null) throw new Error("the claim must win");
    await ledger.claim({ ...meta, lockKey: "b" });
    const latest = await latestSupervisedRun(job, { target: "a" }, t.db);
    expect(latest?.id).toBe(second);
    expect(latest?.open).toBe(true);
    await t.db.execute(sql`DELETE FROM supervised_job_runs`);
  });

  test("openSupervisedRuns answers the inputs whose run is open", async () => {
    const job = defineSupervisedJob({
      name: "supervised-job.test.open",
      description: "Test job.",
      activity: { title: "Test the job", doing: "Testing" },
      acrossSwitch: { finish: "test work stays valid on any commit" },
      input: z.object({ target: z.string(), note: z.string() }),
      channel: { publishAll: () => {} } as unknown as LogChannel,
      lock: (input) => input.target,
      argv: () => ({ argv: ["true"] }),
    });
    const ledger = builtinLedgerFor("supervised-job.test.open", t.db);
    const meta = { attempt: 1, workflowRunId: "wf", words: null };
    const [inA, inB, inC] = ["a", "b", "c"].map((target) => ({
      target,
      note: "x",
    }));
    if (!inA || !inB || !inC) throw new Error("three inputs");
    const inputs = [inA, inB, inC];
    expect(await openSupervisedRuns(job, inputs, t.db)).toEqual([]);

    const a = await ledger.claim({ ...meta, lockKey: "a" });
    const b = await ledger.claim({ ...meta, lockKey: "b" });
    if (a === null || b === null) throw new Error("the claims must win");
    // Another job's open run under the same key is not this job's.
    await builtinLedgerFor("supervised-job.test.other", t.db).claim({
      ...meta,
      lockKey: "c",
    });
    expect(await openSupervisedRuns(job, inputs, t.db)).toEqual([inA, inB]);
    // Closed, the run no longer holds its key.
    await ledger.closeRow(b, ended(0));
    expect(await openSupervisedRuns(job, inputs, t.db)).toEqual([inA]);
  });
});
