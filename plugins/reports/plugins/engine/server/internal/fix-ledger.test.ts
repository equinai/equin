/**
 * Suite for the fix ledger (`fix-ledger.ts`) against a throwaway Postgres
 * seeded with the REAL migration chain: a claim lands (pending), the code
 * containing it goes live (fixed), an occurrence from code containing it
 * regresses it — the report's derived fix state, its notifications restated
 * in place (never moved), and the regression filed as a NEW row on top, in the kind's own variant.
 * Ancestry is real git, in a throwaway repo.
 *
 * Run: `./equin test plugins/reports/plugins/engine`
 * (requires the running embedded cluster — `./equin build` first).
 */

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { type TestDb } from "@plugins/database/plugins/db-test-fixture/server/testing";
import { createMigratedTestDb } from "@plugins/database/plugins/db-test-fixture/plugins/migrated/server/testing";
import { mountProducersForTest } from "@plugins/network/plugins/live/plugins/change-feed/server/testing";
import {
  collectContributions,
  serverErrorSink,
  sinkHandler,
  type ServerErrorReport,
} from "@plugins/framework/plugins/server-core/core";
import { clearCollectedContributions } from "@plugins/framework/plugins/server-core/core/testing";
import { runGit } from "@plugins/primitives/plugins/commit-list/server";
import { _notifications } from "@plugins/shell/plugins/notifications/server";
import { _reports, ReportKind, ReportRecorded } from "@plugins/reports/server";
import { reportIdKind, type ReportId } from "@plugins/reports/core";
import { writeReport } from "./record-report";
import { reportsProducer } from "./producer";
import { ringRowBell } from "./bell";
import { _reportFixClaimsUnknown, _reportFixes } from "./tables";
import {
  recordFixClaims,
  stampFixesContainedIn,
  stampRegression,
} from "./fix-ledger";

const REPORT = reportIdKind.key("report-fix-ledger-test");
// Reports a `Report-fixed-by` claim names after they were already recorded:
// one only from code before the fix, one also from code containing it.
const BEFORE_ONLY = reportIdKind.key("report-fix-ledger-before-only");
const SEEN_AFTER = reportIdKind.key("report-fix-ledger-seen-after");

// The reports announced to ReportRecorded listeners (supervisor streams, the
// investigations automation), in order.
const announced: string[] = [];

describe("fix ledger (real DB)", () => {
  let t: TestDb;
  let unmount: () => void;
  let repo: string;
  let fix: string;
  let later: string;
  let before: string;

  const report = async () =>
    (await t.db.select().from(_reports).where(eq(_reports.id, REPORT)))[0];
  const notes = async () =>
    t.db
      .select()
      .from(_notifications)
      .where(sql`${_notifications.metadata} ->> 'reportId' = ${REPORT}`)
      .orderBy(desc(_notifications.createdAt));

  beforeAll(async () => {
    t = await createMigratedTestDb({ prefix: "report_fixes_test" });
    unmount = mountProducersForTest([reportsProducer], { route: () => {} });
    collectContributions([
      {
        id: "test/report-kind",
        contributions: [
          ReportKind({
            kind: "crash",
            schema: z.record(z.string(), z.unknown()),
            fingerprint: () => "fp-fix",
            meta: {
              tag: "crash",
              notif: "Crash recorded",
              variant: "warning",
              category: "error",
            },
            renderTask: () => ({ title: "t", description: "d" }),
          }),
          ReportRecorded({
            id: "test/recorded",
            onRecorded: (id) => announced.push(id),
          }),
        ],
      },
    ]);
    // before → fix → later: `later` contains the fix, `before` does not.
    repo = await mkdtemp(join(tmpdir(), "report-fixes-"));
    const commit = async (msg: string) => {
      await runGit(
        [
          "-c",
          "user.name=t",
          "-c",
          "user.email=t@t",
          "commit",
          "--allow-empty",
          "-q",
          "-m",
          msg,
        ],
        repo,
      );
      return (await runGit(["rev-parse", "HEAD"], repo)).trim();
    };
    await runGit(["init", "-q"], repo);
    before = await commit("before");
    fix = await commit("fix");
    later = await commit("later");

    const [row] = await writeReport(
      {
        id: REPORT,
        kind: "crash",
        fingerprint: "fp-fix",
        worktree: "wt-test",
        source: "server-crash",
        message: "error watching runs",
        url: null,
        userAgent: null,
        data: {},
        limited: false,
        noise: { ifSkew: false, ifLive: false },
        staleOrigin: false,
        skewProven: false,
        clientId: null,
        buildId: null,
        commit: before,
        occurredAt: new Date(),
        occurrences: 1,
        afterWake: null,
      },
      t.db,
    );
    // The report's bell row before any fix, as recordReport rings it.
    await ringRowBell(row!, t.db);
    await t.db
      .update(_reports)
      .set({ taskId: "task-old-investigation" })
      .where(eq(_reports.id, REPORT));
  });

  afterAll(async () => {
    clearCollectedContributions();
    unmount();
    await t.drop();
    await rm(repo, { recursive: true, force: true });
  });

  test("a landed claim makes it pending, and its notification says so in place", async () => {
    const [first] = await notes();
    const n = await recordFixClaims(
      [{ reportId: REPORT, commit: fix, landedAt: new Date() }],
      repo,
      t.db,
    );
    expect(n).toBe(1);
    expect(await report()).toMatchObject({
      fixState: "pending",
      fixCommit: fix,
    });
    const [note] = await notes();
    expect(note?.id).toBe(first?.id);
    expect(note?.createdAt).toEqual(first?.createdAt);
    expect(note?.state?.tone).toBe("pending");
    // A claim seen again records nothing.
    expect(
      await recordFixClaims(
        [{ reportId: REPORT, commit: fix, landedAt: new Date() }],
        repo,
        t.db,
      ),
    ).toBe(0);
  });

  test("it is fixed only once both carriers contain it", async () => {
    await stampFixesContainedIn(
      { server: later, web: before, repoRoot: repo },
      t.db,
    );
    expect((await report())?.fixState).toBe("pending");
    await stampFixesContainedIn(
      { server: later, web: later, repoRoot: repo },
      t.db,
    );
    expect(await report()).toMatchObject({ fixState: "fixed", fixCommit: fix });
    const all = await notes();
    expect(all).toHaveLength(1);
    expect(all[0]?.state?.tone).toBe("resolved");
  });

  test("a regression files a new row on top in the kind's variant, restates the old one, and unlinks the task", async () => {
    const [old] = await notes();
    announced.length = 0;
    await stampRegression(REPORT, fix, later, new Date(), t.db);
    // Back on the worklist, so its listeners hear of it (once).
    expect(announced).toEqual([REPORT]);
    expect(await report()).toMatchObject({
      fixState: "regressed",
      fixCommit: fix,
      taskId: null,
    });
    const all = await notes();
    expect(all).toHaveLength(2);
    const [top, earlier] = all;
    // Severity is the kind's (a warning here); the regression is its state.
    expect(top?.variant).toBe("warning");
    expect(top?.state?.tone).toBe("recurred");
    expect(earlier?.id).toBe(old?.id);
    expect(earlier?.createdAt).toEqual(old?.createdAt);
    expect(earlier?.state?.tone).toBe("recurred");
    // The first regression wins: a second one changes nothing.
    await stampRegression(REPORT, fix, later, new Date(), t.db);
    expect(await notes()).toHaveLength(2);
    expect(announced).toEqual([REPORT]);
  });

  describe("a claim on an earlier commit (Report-fixed-by)", () => {
    const occur = async (id: ReportId, commit: string, at: Date) =>
      writeReport(
        {
          id,
          kind: "crash",
          fingerprint: `fp-${id}`,
          worktree: "wt-test",
          source: "server-crash",
          message: "error watching runs",
          url: null,
          userAgent: null,
          data: {},
          limited: false,
          noise: { ifSkew: false, ifLive: false },
          staleOrigin: false,
          skewProven: false,
          clientId: null,
          buildId: null,
          commit,
          occurredAt: at,
          occurrences: 1,
          afterWake: null,
        },
        t.db,
      );
    const stateOf = async (id: ReportId) =>
      (await t.db.select().from(_reports).where(eq(_reports.id, id)))[0];
    const fixRow = async (id: ReportId) =>
      (
        await t.db
          .select()
          .from(_reportFixes)
          .where(eq(_reportFixes.reportId, id))
      )[0];

    test("seen only from code before the fix, it is pending like any claim", async () => {
      await occur(BEFORE_ONLY, before, new Date("2026-11-05T10:00:00Z"));
      await recordFixClaims(
        [
          {
            reportId: BEFORE_ONLY,
            commit: fix,
            landedAt: new Date(),
            claimedBy: later,
          },
        ],
        repo,
        t.db,
      );
      expect(await stateOf(BEFORE_ONLY)).toMatchObject({
        fixState: "pending",
        fixCommit: fix,
      });
    });

    test("already seen from code containing the fix, it is regressed at once — the earliest such occurrence", async () => {
      const first = new Date("2026-11-05T10:00:00Z");
      await occur(SEEN_AFTER, before, new Date("2026-11-04T10:00:00Z"));
      await occur(SEEN_AFTER, later, first);
      await occur(SEEN_AFTER, later, new Date("2026-11-06T10:00:00Z"));
      await recordFixClaims(
        [
          {
            reportId: SEEN_AFTER,
            commit: fix,
            landedAt: new Date(),
            claimedBy: later,
          },
        ],
        repo,
        t.db,
      );
      expect(await stateOf(SEEN_AFTER)).toMatchObject({
        fixState: "regressed",
        fixCommit: fix,
      });
      expect(await fixRow(SEEN_AFTER)).toMatchObject({
        regressedAt: first,
        regressedCommit: later,
      });
    });
  });
  // One wrong claim is one fact: history names it on every later read (each
  // advance of main re-reads a day of it), and it used to be re-filed each
  // time — report-1794543026-sp3rlj, 760 occurrences from three commits.
  describe("a claim for a report this database does not hold", () => {
    const UNKNOWN = reportIdKind.key("report-fix-ledger-unknown");
    let filed: ServerErrorReport[] = [];
    const handler = sinkHandler(
      serverErrorSink,
      () => (r: ServerErrorReport) => {
        filed.push(r);
      },
    );
    beforeAll(() => handler.attach());
    afterAll(() => handler.detach());

    test("is filed once, however many passes read it, and a new claiming commit is filed once more", async () => {
      filed = [];
      const claim = { reportId: UNKNOWN, commit: fix, landedAt: new Date() };
      for (let pass = 0; pass < 3; pass++) {
        expect(await recordFixClaims([claim], repo, t.db)).toBe(0);
      }
      expect(filed.map((r) => r.errorType)).toEqual(["UnknownFixedReport"]);
      expect(filed[0]?.message).toContain(fix.slice(0, 12));
      expect(filed[0]?.message).toContain(UNKNOWN);

      // Another commit naming the same id — here a Report-fixed-by claim
      // made by `later` — is another fact: filed once too.
      const reclaim = { ...claim, claimedBy: later };
      for (let pass = 0; pass < 2; pass++) {
        await recordFixClaims([reclaim, claim], repo, t.db);
      }
      expect(filed).toHaveLength(2);
      expect(filed[1]?.message).toContain(later.slice(0, 12));
      expect(filed[1]?.message).toContain("Report-fixed-by");
      // Both stay recorded as unknown, and nothing landed in the ledger.
      expect(
        await t.db
          .select()
          .from(_reportFixClaimsUnknown)
          .where(eq(_reportFixClaimsUnknown.reportId, UNKNOWN)),
      ).toHaveLength(2);
      expect(
        await t.db
          .select()
          .from(_reportFixes)
          .where(eq(_reportFixes.reportId, UNKNOWN)),
      ).toHaveLength(0);
    });

    test("named twice in one batch, it is filed once", async () => {
      filed = [];
      const twice = reportIdKind.key("report-fix-ledger-unknown-twice");
      const claim = { reportId: twice, commit: before, landedAt: new Date() };
      await recordFixClaims([claim, claim], repo, t.db);
      expect(filed).toHaveLength(1);
    });

    // GitHub #6: a fork's `./equin upstream merge` brings upstream's history,
    // full of correct claims about upstream's own reports. Its main is the
    // fetched release plus the fork's own commits on top.
    test("a claim made upstream (merged in with a release) is recorded, not filed; the fork's own still is", async () => {
      filed = [];
      const RELEASE = "refs/release-tags/upstream/v2026.12.15";
      // The release holds `before` and `fix`; `later` is the fork's own.
      await runGit(["update-ref", RELEASE, fix], repo);
      try {
        const upstreams = reportIdKind.key("report-fix-ledger-upstreams");
        const fromUpstream = [
          { reportId: upstreams, commit: fix, landedAt: new Date() },
          // A Report-fixed-by claim is upstream's when its CLAIMING commit is.
          {
            reportId: upstreams,
            commit: before,
            landedAt: new Date(),
            claimedBy: fix,
          },
        ];
        expect(await recordFixClaims(fromUpstream, repo, t.db)).toBe(0);
        expect(filed).toEqual([]);
        expect(
          await t.db
            .select()
            .from(_reportFixClaimsUnknown)
            .where(eq(_reportFixClaimsUnknown.reportId, upstreams)),
        ).toHaveLength(1);

        const own = reportIdKind.key("report-fix-ledger-fork-own");
        await recordFixClaims(
          [
            { reportId: own, commit: later, landedAt: new Date() },
            // The fork's own claim about an upstream commit: the fork made it.
            {
              reportId: own,
              commit: before,
              landedAt: new Date(),
              claimedBy: later,
            },
          ],
          repo,
          t.db,
        );
        expect(filed.map((r) => r.errorType)).toEqual(["UnknownFixedReport"]);
        expect(filed[0]?.message).toContain(later.slice(0, 12));
      } finally {
        await runGit(["update-ref", "-d", RELEASE], repo);
      }
    });

    test("it still lands once its report exists", async () => {
      const late = reportIdKind.key("report-fix-ledger-unknown-late");
      const claim = { reportId: late, commit: fix, landedAt: new Date() };
      expect(await recordFixClaims([claim], repo, t.db)).toBe(0);
      await writeReport(
        {
          id: late,
          kind: "crash",
          fingerprint: "fp-unknown-late",
          worktree: "wt-test",
          source: "server-crash",
          message: "late report",
          url: null,
          userAgent: null,
          data: {},
          limited: false,
          noise: { ifSkew: false, ifLive: false },
          staleOrigin: false,
          skewProven: false,
          clientId: null,
          buildId: null,
          commit: before,
          occurredAt: new Date(),
          occurrences: 1,
          afterWake: null,
        },
        t.db,
      );
      expect(await recordFixClaims([claim], repo, t.db)).toBe(1);
      const [row] = await t.db
        .select()
        .from(_reports)
        .where(eq(_reports.id, late));
      expect(row?.fixState).toBe("pending");
    });
  });
});
