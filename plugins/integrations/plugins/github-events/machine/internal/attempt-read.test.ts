import { describe, expect, test } from "bun:test";
import {
  readRunAttempt,
  unreadableRunReader,
  type AttemptAnswer,
} from "./attempt-read";
import type { GitHubRunPayload } from "./events";
import { parseGhAnswer } from "./gh";
import { RunSchema } from "./events";

const run = { id: 1, run_attempt: 1 } as GitHubRunPayload;

function answers(...seq: AttemptAnswer[]) {
  const waited: number[] = [];
  let reads = 0;
  return {
    read: () => Promise.resolve(seq[Math.min(reads++, seq.length - 1)]!),
    wait: (ms: number) => {
      waited.push(ms);
      return Promise.resolve();
    },
    waited,
    reads: () => reads,
  };
}

describe("readRunAttempt", () => {
  test("a served attempt is read at once", async () => {
    const a = answers({ kind: "found", value: run });
    expect(await readRunAttempt(a.read, a.wait)).toEqual({
      kind: "read",
      run,
    });
    expect(a.waited).toEqual([]);
  });

  test("a 404 then a null body (a just-created run) are waited out", async () => {
    const a = answers(
      { kind: "not-found" },
      { kind: "found", value: null },
      { kind: "found", value: run },
    );
    expect(await readRunAttempt(a.read, a.wait)).toEqual({
      kind: "read",
      run,
    });
    expect(a.waited).toEqual([1_000, 2_000]);
  });

  test("still not served after every wait is a state, not a throw", async () => {
    const a = answers({ kind: "not-found" });
    expect(await readRunAttempt(a.read, a.wait)).toEqual({
      kind: "not-readable-yet",
      tries: 4,
    });
    expect(a.waited).toEqual([1_000, 2_000, 4_000]);
    expect(a.reads()).toBe(4);
  });

  test("any other failure throws", async () => {
    await expect(
      readRunAttempt(
        () => Promise.reject(new Error("gh: Bad credentials (HTTP 401)")),
        () => Promise.resolve(),
      ),
    ).rejects.toThrow("HTTP 401");
  });
});

describe("unreadableRunReader", () => {
  test("a job still to run has later deliveries that read its run", () => {
    expect(unreadableRunReader({ status: "queued" })).toBe("next-delivery");
    expect(unreadableRunReader({ status: "in_progress" })).toBe(
      "next-delivery",
    );
  });
  test("a completed job may be the run's last delivery: the repo owes a catch-up", () => {
    expect(unreadableRunReader({ status: "completed" })).toBe("catch-up");
  });
});

describe("parseGhAnswer", () => {
  test("a null body the attempt read allows parses as null", () => {
    expect(parseGhAnswer("p", "null", RunSchema.nullable())).toBeNull();
  });
  test("a refused body names the read and the body", () => {
    expect(() =>
      parseGhAnswer("repos/o/r/actions/runs/1/attempts/1", "null", RunSchema),
    ).toThrow(
      /gh api repos\/o\/r\/actions\/runs\/1\/attempts\/1 answered a body its schema refuses.*body: null/s,
    );
  });
});
