/** What a build is asked for: the loaded index, and the code of the asker. */
export type BuildRequest = { indexKey: string; code: string };

/**
 * How long one request is left alone: the job's five attempts wait ~85 s in
 * all, plus the runs, so this is a wide margin and not a strict bound. Asked
 * again while attempts are left, a second run could take the lock between two
 * of the first's, which then dead-letters as a lost claim though the catalog
 * was built.
 */
export const ASK_AGAIN_AFTER_MS = 5 * 60_000;

/**
 * Asks for builds, once per wanted catalog per `ASK_AGAIN_AFTER_MS`. Readers
 * call it on every read that finds no current catalog: a request whose attempts
 * all failed (it is then reported) is made again by the first read
 * `ASK_AGAIN_AFTER_MS` after it was made, and one that could not be queued by
 * the very next read.
 */
export function createBuildAsker(opts: {
  enqueue: (request: BuildRequest) => Promise<unknown>;
  now: () => number;
}): (request: BuildRequest) => Promise<void> {
  let asked: (BuildRequest & { at: number }) | null = null;
  return async (request) => {
    if (
      asked !== null &&
      asked.indexKey === request.indexKey &&
      asked.code === request.code &&
      opts.now() - asked.at < ASK_AGAIN_AFTER_MS
    ) {
      return;
    }
    // Set before the await: reads arrive together.
    const mine = { ...request, at: opts.now() };
    asked = mine;
    try {
      await opts.enqueue(request);
    } catch (err) {
      if (asked === mine) asked = null;
      throw err;
    }
  };
}
