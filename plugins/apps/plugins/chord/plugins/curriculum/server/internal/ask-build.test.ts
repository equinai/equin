import { describe, expect, test } from "bun:test";
import {
  ASK_AGAIN_AFTER_MS,
  createBuildAsker,
  type BuildRequest,
} from "./ask-build";

const A = { indexKey: "index-a", code: "code-1" };

function setup(fail: () => boolean = () => false) {
  const queued: BuildRequest[] = [];
  const clock = { ms: 0 };
  const ask = createBuildAsker({
    now: () => clock.ms,
    enqueue: async (request) => {
      if (fail()) throw new Error("the queue refused");
      queued.push(request);
    },
  });
  return { queued, clock, ask };
}

describe("createBuildAsker", () => {
  test("reads arriving together ask once", async () => {
    const { queued, ask } = setup();
    await Promise.all([ask(A), ask(A), ask(A)]);
    expect(queued).toEqual([A]);
  });

  test("asks again once the attempts are over", async () => {
    const { queued, clock, ask } = setup();
    await ask(A);
    clock.ms = ASK_AGAIN_AFTER_MS - 1;
    await ask(A);
    expect(queued).toHaveLength(1);
    clock.ms = ASK_AGAIN_AFTER_MS;
    await ask(A);
    expect(queued).toHaveLength(2);
  });

  test("another index or other code is another request", async () => {
    const { queued, ask } = setup();
    await ask(A);
    await ask({ ...A, indexKey: "index-b" });
    await ask({ ...A, code: "code-2" });
    expect(queued).toHaveLength(3);
  });

  test("a request that could not be queued is made by the next read", async () => {
    let down = true;
    const { queued, ask } = setup(() => down);
    await expect(ask(A)).rejects.toThrow("the queue refused");
    down = false;
    await ask(A);
    expect(queued).toEqual([A]);
  });
});
