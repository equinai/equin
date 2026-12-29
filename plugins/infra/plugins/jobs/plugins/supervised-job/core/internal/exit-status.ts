/**
 * The exit status of a `run`-body child that failed for a reason expected to
 * clear on its own — today exactly one: the database refused its connection
 * because the server side was full (`isConnectionCapacityRefusal`:
 * pgbouncer's `max_client_conn`, Postgres's 53300). The child could not even
 * record that on its run's row — the row is in the database that refused it —
 * so the status itself carries the classification to whoever waits on the run.
 *
 * 75 is EX_TEMPFAIL from sysexits.h: "temporary failure, the user is invited to
 * retry". A waiter reads it as back-pressure: retry later, and do not count it
 * as the work failing (`worktree.prepare`'s waiter, `prepareWorktree`). Every
 * other failure still exits 1.
 */
export const SUPERVISED_EXIT_TEMPFAIL = 75;

/**
 * The exit status of a `run`-body child whose database was not set up for its
 * code (server-core's `SchemaNotReadyError`): only the serving backend sets the
 * schema up, and no build or deploy in flight did it for this code (database's
 * `awaitSchemaLayer`, which waits only while one is) — a worktree whose edits
 * were not built, a deploy that failed or built other code. Not a fault of the work: the same input runs once the
 * backend serving that code has booted. Outside sysexits' 64–78, so it is never
 * read as one of theirs.
 */
export const SUPERVISED_EXIT_SCHEMA_NOT_READY = 79;

/**
 * The exit status of a `run`-body child started from a main slot main has
 * moved past (server-core's `SchemaNotReadyError` with `superseded`): a
 * backend main was leaving dispatched it, and the new backend had already set
 * the database up for newer code. The body never ran — the child stopped in
 * its boot — so this is not an outcome of the work: `superviseRuns` starts the
 * run again (`SUPERSEDED_RESPAWNS`), and its next dispatch lands on the backend
 * main serves now. Only once those re-runs are spent is it the job's failure.
 */
export const SUPERVISED_EXIT_SUPERSEDED = 80;

/**
 * The exit status `./equin run` gives an e2e script that FAILED in a run the
 * machine slept through (e2e-harness's `sleepThatCutRun`). A browser's own
 * timeouts count the time asleep, so the failure says nothing about the app:
 * `superviseRuns` runs the script once more when the machine is fully awake,
 * and a second run cut the same way ends without a report. Only read off a
 * child that is `./equin run` — any other command's 81 is its own.
 */
export const SUPERVISED_EXIT_SLEPT_THROUGH = 81;
