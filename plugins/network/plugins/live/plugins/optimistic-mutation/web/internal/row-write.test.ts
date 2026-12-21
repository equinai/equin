import { describe, expect, it } from "bun:test";
import { resourceSendLaneKey } from "@plugins/network/plugins/live/web";
import { rowPatchesOf } from "@plugins/network/plugins/live/web/testing";
import type { LiveRowsCollection } from "@plugins/network/plugins/live/core";
import { rowPrediction, writeRowsAcross } from "./row-write";

type Row = { id: string; status: string };

// The overlay is keyed by the collection's key alone.
const collection = (key: string) =>
  ({ key }) as unknown as LiveRowsCollection<Row>;

const deferred = <T>() => {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe("writeRowsAcross", () => {
  it("pushes every collection's patch at once, before the send answers, and drops them all when it is refused", async () => {
    const byId = collection("wra.by-id");
    const live = collection("wra.live");
    const send = deferred<never>();
    const written = writeRowsAcross(
      [
        rowPrediction(byId, {
          ids: ["c1"],
          columns: [],
          apply: (r) => ({ ...r, status: "done" }),
        }),
        rowPrediction(live, { ids: ["c1"], columns: [], apply: () => null }),
      ],
      {
        lane: resourceSendLaneKey("wra.lane", { id: "c1" }),
        send: () => send.promise,
      },
    );
    expect(rowPatchesOf("wra.by-id")).toHaveLength(1);
    expect(rowPatchesOf("wra.live")).toHaveLength(1);
    send.reject(new Error("refused"));
    await expect(written).rejects.toThrow("refused");
    await written.catch((err: unknown) => {
      if (!(err instanceof Error) || err.message !== "refused") throw err;
    });
    expect(rowPatchesOf("wra.by-id")).toHaveLength(0);
    expect(rowPatchesOf("wra.live")).toHaveLength(0);
  });

  it("acks every patch with the send's answer, and returns it", async () => {
    const byId = collection("wra2.by-id");
    const answer = await writeRowsAcross(
      [
        rowPrediction(byId, {
          ids: ["c1"],
          columns: [],
          apply: (r) => ({ ...r, status: "done" }),
        }),
      ],
      {
        lane: resourceSendLaneKey("wra2.lane", { id: "c1" }),
        send: () => Promise.resolve({ dropped: true }),
      },
    );
    expect(answer).toEqual({ dropped: true });
    const [entry] = rowPatchesOf("wra2.by-id");
    expect(entry?.ackedAt).not.toBeNull();
  });

  it("orders two writes on one lane: the second leaves once the first settles", async () => {
    const lane = resourceSendLaneKey("wra3.lane", { id: "c1" });
    const first = deferred<string>();
    const order: string[] = [];
    const a = writeRowsAcross([], {
      lane,
      send: () => {
        order.push("close sent");
        return first.promise;
      },
    });
    const b = writeRowsAcross([], {
      lane,
      send: () => {
        order.push("restore sent");
        return Promise.resolve("restored");
      },
    });
    await Promise.resolve();
    expect(order).toEqual(["close sent"]);
    first.resolve("closed");
    expect(await a).toBe("closed");
    expect(await b).toBe("restored");
    expect(order).toEqual(["close sent", "restore sent"]);
  });
});
