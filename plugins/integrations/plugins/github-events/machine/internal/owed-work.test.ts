import { describe, expect, test } from "bun:test";
import { SpawnFailedError } from "@plugins/infra/plugins/spawn/core";
import { GhUnreachableError } from "@plugins/integrations/plugins/github-cli/core";
import type { SleepStamp } from "@plugins/packages/plugins/sleep-clock/plugins/stamp/core";
import { createOwedWork } from "./owed-work";

const REPO = "equinai/equin";

/** A ledger over fakes: each catch-up runs the next scripted step. */
function harness(opts: { clock?: "readable" | "unreadable" } = {}) {
  let asleepMs = 0;
  let dark = false;
  const steps: (() => Promise<void>)[] = [];
  const calls: string[] = [];
  const reports: { repo: string; message: string }[] = [];
  const logs: string[] = [];
  const ledger = createOwedWork({
    name: "test.owed",
    what: (repo) => `catching up ${repo}`,
    run: (repo) => {
      calls.push(repo);
      const step = steps.shift();
      return step === undefined ? Promise.resolve() : step();
    },
    held: () => (dark ? "the machine is in a dark wake" : null),
    sleepStamp: (): SleepStamp | null =>
      opts.clock === "unreadable" ? null : { boot: "b1", asleepMs },
    report: (repo, err) =>
      reports.push({ repo, message: (err as Error).message }),
    log: (line) => logs.push(line),
  });
  return {
    ledger,
    calls,
    /** The machine is (or is no longer) in a dark wake. */
    setDark(value: boolean) {
      dark = value;
    },
    /** The next attempt fails as the machine turns dark (a sleep's entry). */
    failTurningDarkNext(message: string) {
      steps.push(() => {
        dark = true;
        return Promise.reject(new Error(message));
      });
    },
    reports,
    logs,
    /** The next catch-up fails; with `sleepMs`, the machine sleeps through it first. */
    failNext(message: string, sleepMs = 0) {
      steps.push(() => {
        asleepMs += sleepMs;
        return Promise.reject(new Error(message));
      });
    },
    succeedNext() {
      steps.push(() => Promise.resolve());
    },
    /** The next attempt never reaches GitHub: gh's own DNS failure. */
    failUnreachableNext() {
      const stderr =
        "error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com";
      const argv = ["gh", "api", `repos/${REPO}/hooks`];
      steps.push(() =>
        Promise.reject(
          new GhUnreachableError(
            argv,
            "error connecting to api.github.com",
            new SpawnFailedError(argv, {
              exitCode: 1,
              signalCode: null,
              timedOut: false,
              stdout: "",
              stderr,
              ended: "exit 1",
            }),
            "ENOTFOUND",
          ),
        ),
      );
    },
    /** The next catch-up waits on `gate` (a reconnect lands mid-attempt). */
    holdNext(gate: Promise<void>) {
      steps.push(() => gate);
    },
  };
}

const RESET =
  "read tcp 192.168.1.8:61039->20.250.119.72:443: read: connection reset by peer";

describe("owed work", () => {
  test("a ping runs the catch-up; success pays it off", async () => {
    const h = harness();
    h.ledger.owe(REPO);
    await h.ledger.idle(REPO);
    expect(h.calls).toEqual([REPO]);
    expect(h.ledger.owed()).toEqual([]);
    expect(h.reports).toEqual([]);
  });

  test("an attempt a sleep cut off is run again at once, logged, not reported", async () => {
    const h = harness();
    h.failNext(RESET, 993_632);
    h.succeedNext();
    h.ledger.owe(REPO);
    await h.ledger.idle(REPO);
    expect(h.calls).toEqual([REPO, REPO]);
    expect(h.reports).toEqual([]);
    expect(h.logs).toHaveLength(1);
    expect(h.logs[0]).toContain("cut by a 994 s machine sleep");
    expect(h.ledger.owed()).toEqual([]);
  });

  test("a failure an awake machine met is reported, and stays owed until a wake retries it", async () => {
    const h = harness();
    h.failNext(RESET);
    h.ledger.owe(REPO);
    await h.ledger.idle(REPO);
    expect(h.reports).toEqual([{ repo: REPO, message: RESET }]);
    expect(h.ledger.owed()).toEqual([REPO]);

    h.succeedNext();
    h.ledger.retryOwed();
    await h.ledger.idle(REPO);
    expect(h.calls).toEqual([REPO, REPO]);
    expect(h.ledger.owed()).toEqual([]);
  });

  test("GitHub not reached (network not back at the wake) is not reported, and stays owed until the next wake (report-1797323411-58wxhu)", async () => {
    const h = harness();
    h.failUnreachableNext();
    h.ledger.owe(REPO);
    await h.ledger.idle(REPO);
    expect(h.reports).toEqual([]);
    // Not retried at once: no timer, no loop — the next signal asks again.
    expect(h.calls).toEqual([REPO]);
    expect(h.ledger.owed()).toEqual([REPO]);
    expect(h.logs).toHaveLength(1);
    expect(h.logs[0]).toContain("could not reach GitHub");

    h.succeedNext();
    h.ledger.retryOwed();
    await h.ledger.idle(REPO);
    expect(h.calls).toEqual([REPO, REPO]);
    expect(h.ledger.owed()).toEqual([]);
    expect(h.reports).toEqual([]);
  });

  test("in a dark wake nothing runs: owed, logged, run at the next full wake (report-1797746555-z474zb)", async () => {
    const h = harness();
    h.setDark(true);
    h.ledger.owe(REPO);
    await h.ledger.idle(REPO);
    expect(h.calls).toEqual([]);
    expect(h.ledger.owed()).toEqual([REPO]);
    expect(h.logs[0]).toContain("waits for the next wake");

    // The next dark wake: still held.
    h.ledger.retryOwed();
    await h.ledger.idle(REPO);
    expect(h.calls).toEqual([]);

    h.setDark(false);
    h.ledger.retryOwed();
    await h.ledger.idle(REPO);
    expect(h.calls).toEqual([REPO]);
    expect(h.ledger.owed()).toEqual([]);
    expect(h.reports).toEqual([]);
  });

  test("a run of dark wakes starts no attempt and logs the hold once (report-1797885300-7lf0fs)", async () => {
    const h = harness();
    h.failUnreachableNext();
    h.ledger.owe(REPO);
    await h.ledger.idle(REPO);
    h.logs.length = 0;

    // A Mac on a nearly empty battery: a dark wake every ~8 s for minutes.
    h.setDark(true);
    for (let i = 0; i < 100; i++) h.ledger.retryOwed();
    await h.ledger.idle(REPO);
    expect(h.calls).toEqual([REPO]);
    expect(h.logs).toEqual([
      "catching up equinai/equin waits for the next wake: the machine is in a dark wake",
    ]);

    // The full wake runs it; a later hold is logged again.
    h.setDark(false);
    h.failUnreachableNext();
    h.ledger.retryOwed();
    await h.ledger.idle(REPO);
    expect(h.calls).toEqual([REPO, REPO]);
    h.setDark(true);
    h.ledger.retryOwed();
    h.ledger.retryOwed();
    await h.ledger.idle(REPO);
    expect(
      h.logs.filter((l) => l.includes("waits for the next wake")),
    ).toHaveLength(2);
  });

  test("a failure met as the machine turned dark is logged, not reported, and stays owed", async () => {
    const h = harness();
    h.failTurningDarkNext("no usable hook");
    h.ledger.owe(REPO);
    await h.ledger.idle(REPO);
    expect(h.reports).toEqual([]);
    expect(h.calls).toEqual([REPO]);
    expect(h.ledger.owed()).toEqual([REPO]);
    expect(h.logs[0]).toContain("owed until the next wake");
  });

  test("GitHub answering an error (4xx / 5xx) is still reported", async () => {
    const h = harness();
    h.failNext("gh: Not Found (HTTP 404)");
    h.failNext("gh: Server Error (HTTP 502)");
    h.ledger.owe(REPO);
    await h.ledger.idle(REPO);
    h.ledger.retryOwed();
    await h.ledger.idle(REPO);
    expect(h.reports.map((r) => r.message)).toEqual([
      "gh: Not Found (HTTP 404)",
      "gh: Server Error (HTTP 502)",
    ]);
    expect(h.ledger.owed()).toEqual([REPO]);
  });

  test("a failure that persists is reported at every attempt", async () => {
    const h = harness();
    h.failNext("HTTP 502");
    h.failNext("HTTP 502");
    h.ledger.owe(REPO);
    await h.ledger.idle(REPO);
    h.ledger.retryOwed();
    await h.ledger.idle(REPO);
    expect(h.reports.map((r) => r.message)).toEqual(["HTTP 502", "HTTP 502"]);
    expect(h.ledger.owed()).toEqual([REPO]);
  });

  test("a sleep-cut retry that then fails awake is reported", async () => {
    const h = harness();
    h.failNext(RESET, 600_000);
    h.failNext("could not resolve host api.github.com");
    h.ledger.owe(REPO);
    await h.ledger.idle(REPO);
    expect(h.calls).toEqual([REPO, REPO]);
    expect(h.reports.map((r) => r.message)).toEqual([
      "could not resolve host api.github.com",
    ]);
    expect(h.ledger.owed()).toEqual([REPO]);
  });

  test("where the sleep clock cannot be read, a failure is reported", async () => {
    const h = harness({ clock: "unreadable" });
    h.failNext(RESET);
    h.ledger.owe(REPO);
    await h.ledger.idle(REPO);
    expect(h.reports).toHaveLength(1);
    expect(h.calls).toEqual([REPO]);
  });

  test("a wake with nothing owed runs nothing", async () => {
    const h = harness();
    h.ledger.retryOwed();
    h.ledger.owe(REPO);
    await h.ledger.idle(REPO);
    h.ledger.retryOwed();
    await h.ledger.idle(REPO);
    expect(h.calls).toEqual([REPO]);
  });

  test("a reconnect during an attempt owes one more attempt after it", async () => {
    const h = harness();
    let open!: () => void;
    h.holdNext(new Promise<void>((r) => (open = r)));
    h.ledger.owe(REPO);
    h.ledger.owe(REPO); // the forwarder reconnected while the first ran
    open();
    await h.ledger.idle(REPO);
    expect(h.calls).toEqual([REPO, REPO]);
    expect(h.ledger.owed()).toEqual([]);
  });

  test("forgotten (forwarders stopped) mid-attempt: its failure is neither reported nor retried", async () => {
    const h = harness();
    let fail!: (err: Error) => void;
    h.holdNext(new Promise<void>((_, reject) => (fail = reject)));
    h.ledger.owe(REPO);
    h.ledger.forgetAll();
    fail(new Error("no forwarder runs"));
    await h.ledger.idle(REPO);
    expect(h.reports).toEqual([]);
    expect(h.calls).toEqual([REPO]);
    h.ledger.retryOwed();
    await h.ledger.idle(REPO);
    expect(h.calls).toEqual([REPO]);
  });

  test("a ping whose own 30 s bound expired across a sleep is asked again, not reported (report-1796708391-8i70kn)", async () => {
    const h = harness();
    h.failNext(
      "Command failed (killed by SIGTERM from this call's own 30 s deadline, after 30.0 s awake and 0.04 s of CPU): gh api -X POST repos/equinai/pgbouncer-embedded/hooks/722156813/pings",
      4_344_000,
    );
    h.succeedNext();
    h.ledger.owe(REPO);
    await h.ledger.idle(REPO);
    expect(h.calls).toEqual([REPO, REPO]);
    expect(h.reports).toEqual([]);
    expect(h.logs[0]).toContain("cut by a 4344 s machine sleep");
    expect(h.ledger.owed()).toEqual([]);
  });

  test("settled mid-attempt (connected another way, or its forwarder died): its failure is neither reported nor retried", async () => {
    const h = harness();
    let fail!: (err: Error) => void;
    h.holdNext(new Promise<void>((_, reject) => (fail = reject)));
    h.ledger.owe(REPO);
    h.ledger.settle(REPO);
    fail(new Error("expected one forwarder hook, found 0"));
    await h.ledger.idle(REPO);
    expect(h.reports).toEqual([]);
    expect(h.ledger.owed()).toEqual([]);
    h.ledger.retryOwed();
    await h.ledger.idle(REPO);
    expect(h.calls).toEqual([REPO]);
  });
});
