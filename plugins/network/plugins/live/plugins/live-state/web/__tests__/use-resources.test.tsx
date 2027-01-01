/**
 * `useResources` — a varying list of tuples of one resource, each read exactly
 * as `useResource` reads one. Over `createLiveStateHarness` (a real client and its QueryClient):
 *
 * - the subscription set moves by DIFF: add / remove / reorder observe and
 *   unobserve only the tuples that entered or left, and a kept tuple is never
 *   unobserved (its socket subscription would lapse);
 * - a tuple also read by a `useResource` shares its refcount: unmounting one
 *   reader leaves it subscribed for the other;
 * - each tuple's result is `useResource`'s: loading until its own value lands;
 * - each tuple's mount→settle is reported once per observation, as `useResource`
 *   reports its one, and only for one that waited: one holding its value from its first
 *   render reports nothing (its boot's few hundred overflowed the sink's hold);
 * - `release: "now"` lets a dropped tuple go at once (unmount keeps the
 *   keep-alive), and each tuple carries its `appliedSeq`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "@plugins/primitives/plugins/log-channels/web",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    clientLog: () => {},
  }),
);

import { act, render, renderHook, waitFor } from "@testing-library/react";
import { z } from "zod";
import {
  createRowReadGate,
  pendingMountSnapshot,
  queryKeyFor,
  RowReadScope,
  slowResourceReportSink,
  useResource,
  useResources,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import type { SlowResourceInfo } from "../slow-resource-reporter";
import type { NotificationsClient } from "../notifications-client";
import { ResourceHttpError } from "../resource-http-errors";
import { createLiveStateHarness } from "../testing";
import {
  registerResourceDescriptor,
  type ResourceDescriptor,
} from "@plugins/network/plugins/live/plugins/live-state/core";

let seq = 0;
/** A pushed descriptor (a `liveValue`'s shape): loading until a value lands. */
const descriptor = (): ResourceDescriptor<number[], { n: string }> => {
  const d: ResourceDescriptor<number[], { n: string }> = {
    key: `test.use-resources.${seq++}`,
    schema: z.array(z.number()),
    validateParams: () => {},
  };
  registerResourceDescriptor(d as ResourceDescriptor<unknown>);
  return d;
};

function spyNotifications(notifications: NotificationsClient) {
  vi.spyOn(notifications, "hasEverBeenReady").mockReturnValue(true);
  const observe = vi.spyOn(notifications, "observe");
  const unobserve = vi.spyOn(notifications, "unobserve");
  const names = (spy: typeof observe | typeof unobserve) =>
    spy.mock.calls.map((c) => (c[1] as { n: string }).n);
  return { notifications, observe, unobserve, names };
}

const tuple = (n: string) => ({ n });

describe("useResources", () => {
  it("observes each tuple once, and moves the set by diff on add / remove / reorder", () => {
    const d = descriptor();
    const live = createLiveStateHarness();
    const { rerender, unmount } = renderHook(
      ({ list }: { list: { n: string }[] }) => useResources(d, list),
      {
        wrapper: live.Wrapper,
        initialProps: { list: [tuple("a"), tuple("b")] },
      },
    );
    const { observe, unobserve, names } = spyNotifications(live.notifications);
    observe.mockClear();
    unobserve.mockClear();

    // Add c, keep a and b.
    rerender({ list: [tuple("a"), tuple("b"), tuple("c")] });
    expect(names(observe)).toEqual(["c"]);
    expect(names(unobserve)).toEqual([]);

    // Reorder: nothing enters or leaves.
    rerender({ list: [tuple("c"), tuple("a"), tuple("b")] });
    expect(names(observe)).toEqual(["c"]);
    expect(names(unobserve)).toEqual([]);

    // Replace b with d: d observed, b unobserved; a and c untouched.
    rerender({ list: [tuple("c"), tuple("a"), tuple("d")] });
    expect(names(observe)).toEqual(["c", "d"]);
    expect(names(unobserve)).toEqual(["b"]);

    unmount();
    expect(names(unobserve).sort()).toEqual(["a", "b", "c", "d"]);
  });

  it("release now: a tuple dropped from the list is let go at once; unmounting keeps the keep-alive", () => {
    const d = descriptor();
    const live = createLiveStateHarness();
    const { rerender, unmount } = renderHook(
      ({ list }: { list: { n: string }[] }) =>
        useResources(d, list, { release: "now" }),
      {
        wrapper: live.Wrapper,
        initialProps: { list: [tuple("a"), tuple("b")] },
      },
    );
    const { unobserve } = spyNotifications(live.notifications);
    unobserve.mockClear();
    rerender({ list: [tuple("a")] });
    expect(
      unobserve.mock.calls.map((c) => [(c[1] as { n: string }).n, c[3]]),
    ).toEqual([["b", "now"]]);
    unmount();
    expect(
      unobserve.mock.calls.map((c) => [(c[1] as { n: string }).n, c[3]]),
    ).toEqual([
      ["b", "now"],
      ["a", undefined],
    ]);
  });

  it("each tuple carries where its value was last applied (appliedSeq)", async () => {
    const d = descriptor();
    const live = createLiveStateHarness();
    const { result } = renderHook(
      () => useResources(d, [tuple("a"), tuple("b")]),
      { wrapper: live.Wrapper },
    );
    const { notifications } = spyNotifications(live.notifications);
    expect(result.current.map((r) => r.appliedSeq)).toEqual([0, 0]);
    vi.spyOn(notifications, "appliedSeq").mockImplementation((_key, params) =>
      (params as { n: string }).n === "a" ? 7 : 3,
    );
    act(() => {
      live.queryClient.setQueryData(queryKeyFor(d.key, tuple("a")), [1]);
      live.queryClient.setQueryData(queryKeyFor(d.key, tuple("b")), [2]);
    });
    await waitFor(() =>
      expect(result.current.map((r) => r.status)).toEqual(["ready", "ready"]),
    );
    expect(result.current.map((r) => r.appliedSeq)).toEqual([7, 3]);
  });

  it("shares a tuple's refcount with a useResource on the same tuple", () => {
    const d = descriptor();
    const live = createLiveStateHarness();
    function Many({ list }: { list: { n: string }[] }) {
      useResources(d, list);
      return null;
    }
    function One() {
      useResource(d, tuple("a"));
      return null;
    }
    const wrapper = live.Wrapper;
    const view = render(
      <>
        <Many list={[tuple("a"), tuple("b")]} />
        <One />
      </>,
      { wrapper },
    );
    const { notifications } = spyNotifications(live.notifications);
    const refcount = (n: string): number | undefined =>
      notifications
        .debugSnapshot()
        .subs.find((s) => s.key === d.key && s.paramsKey === `{"n":"${n}"}`)
        ?.refcount;
    expect(refcount("a")).toBe(2);
    expect(refcount("b")).toBe(1);

    // The list drops a: the single read keeps it subscribed.
    view.rerender(
      <>
        <Many list={[tuple("b")]} />
        <One />
      </>,
    );
    expect(refcount("a")).toBe(1);
    expect(refcount("b")).toBe(1);
  });

  it("each tuple is loading until its own value lands, and counts as a pending mount until then", async () => {
    const d = descriptor();
    const live = createLiveStateHarness();
    const before = pendingMountSnapshot().pending;
    const { result } = renderHook(
      () => useResources(d, [tuple("a"), tuple("b")]),
      { wrapper: live.Wrapper },
    );
    spyNotifications(live.notifications);
    expect(result.current.map((r) => r.status)).toEqual(["loading", "loading"]);
    expect(pendingMountSnapshot().pending - before).toBe(2);

    act(() => {
      live.queryClient.setQueryData(queryKeyFor(d.key, tuple("b")), [2]);
    });
    await waitFor(() =>
      expect(result.current.map((r) => r.status)).toEqual(["loading", "ready"]),
    );
    const b = result.current[1]!;
    if (b.status !== "ready") throw new Error("unreachable");
    expect(b.data).toEqual([2]);
    expect(pendingMountSnapshot().pending - before).toBe(1);
  });

  it("a kept tuple's data keeps its identity across a reorder, a grow and a shrink", async () => {
    const d = descriptor();
    const live = createLiveStateHarness();
    live.queryClient.setQueryData(queryKeyFor(d.key, tuple("a")), [1]);
    live.queryClient.setQueryData(queryKeyFor(d.key, tuple("b")), [2]);
    const { result, rerender } = renderHook(
      ({ list }: { list: { n: string }[] }) => useResources(d, list),
      {
        wrapper: live.Wrapper,
        initialProps: { list: [tuple("a"), tuple("b")] },
      },
    );
    spyNotifications(live.notifications);
    const dataOf = (i: number) => {
      const r = result.current[i]!;
      return r.status === "ready" ? r.data : undefined;
    };
    await waitFor(() => expect(dataOf(1)).toEqual([2]));
    const a = dataOf(0);
    const b = dataOf(1);
    // Reorder: positional sharing would merge a's data into b's slot.
    rerender({ list: [tuple("b"), tuple("a")] });
    expect(dataOf(0)).toBe(b);
    expect(dataOf(1)).toBe(a);
    // Grow before them, then shrink: still the cache's own objects.
    rerender({ list: [tuple("c"), tuple("b"), tuple("a")] });
    expect(result.current[0]!.status).toBe("loading");
    expect(dataOf(1)).toBe(b);
    expect(dataOf(2)).toBe(a);
    rerender({ list: [tuple("a")] });
    expect(dataOf(0)).toBe(a);
  });

  it("an unchanged tuple keeps its result object when another tuple changes", async () => {
    const d = descriptor();
    const live = createLiveStateHarness();
    live.queryClient.setQueryData(queryKeyFor(d.key, tuple("a")), [1]);
    live.queryClient.setQueryData(queryKeyFor(d.key, tuple("b")), [2]);
    const { result } = renderHook(
      () => useResources(d, [tuple("a"), tuple("b")]),
      { wrapper: live.Wrapper },
    );
    spyNotifications(live.notifications);
    await waitFor(() => expect(result.current[1]!.status).toBe("ready"));
    const a = result.current[0]!;
    const b = result.current[1]!;
    act(() => {
      live.queryClient.setQueryData(queryKeyFor(d.key, tuple("b")), [3]);
    });
    await waitFor(() => {
      const r = result.current[1]!;
      expect(r.status === "ready" ? r.data : undefined).toEqual([3]);
    });
    // a did not move: the same result, so the same `refetch`.
    expect(result.current[0]).toBe(a);
    expect(result.current[1]).not.toBe(b);
  });

  it("refetch starts a new read even while one is in flight", async () => {
    const d = descriptor();
    const live = createLiveStateHarness();
    live.queryClient.setQueryData(queryKeyFor(d.key, tuple("a")), [1]);
    const { result } = renderHook(() => useResources(d, [tuple("a")]), {
      wrapper: live.Wrapper,
    });
    const { notifications } = spyNotifications(live.notifications);
    await waitFor(() => expect(result.current[0]!.status).toBe("ready"));
    let reads = 0;
    vi.spyOn(notifications, "fetchOverHttp").mockImplementation(() => {
      reads++;
      return new Promise(() => {});
    });
    void result.current[0]!.refetch();
    void result.current[0]!.refetch();
    await waitFor(() => expect(reads).toBe(2));
  });

  it("reports each tuple's mount→settle once, when its own value lands", async () => {
    const d = descriptor();
    const reports: SlowResourceInfo[] = [];
    slowResourceReportSink.register((r) => {
      if (r.key === d.key) reports.push(r);
    });
    try {
      const live = createLiveStateHarness();
      const { result, rerender } = renderHook(
        () => useResources(d, [tuple("a"), tuple("b")]),
        { wrapper: live.Wrapper },
      );
      spyNotifications(live.notifications);
      expect(reports).toEqual([]);
      act(() => {
        live.queryClient.setQueryData(queryKeyFor(d.key, tuple("b")), [2]);
      });
      await waitFor(() => expect(result.current[1]!.status).toBe("ready"));
      expect(reports.map((r) => r.params)).toEqual([tuple("b")]);
      act(() => {
        live.queryClient.setQueryData(queryKeyFor(d.key, tuple("a")), [1]);
        live.queryClient.setQueryData(queryKeyFor(d.key, tuple("b")), [3]);
      });
      await waitFor(() => expect(result.current[0]!.status).toBe("ready"));
      rerender();
      expect(reports.map((r) => r.params)).toEqual([tuple("b"), tuple("a")]);
      expect(reports.every((r) => r.durationMs >= 0)).toBe(true);
    } finally {
      slowResourceReportSink.register(null);
    }
  });

  it("reports no settle for a tuple holding its value from its first render", async () => {
    const d = descriptor();
    const reports: SlowResourceInfo[] = [];
    slowResourceReportSink.register((r) => {
      if (r.key === d.key) reports.push(r);
    });
    try {
      const live = createLiveStateHarness();
      // "a" is held before anyone reads it (boot-hydrated); "b" is not.
      live.queryClient.setQueryData(queryKeyFor(d.key, tuple("a")), [1]);
      const many = renderHook(() => useResources(d, [tuple("a"), tuple("b")]), {
        wrapper: live.Wrapper,
      });
      const one = renderHook(() => useResource(d, tuple("a")), {
        wrapper: live.Wrapper,
      });
      expect(many.result.current[0]!.status).toBe("ready");
      expect(one.result.current.status).toBe("ready");
      act(() => {
        live.queryClient.setQueryData(queryKeyFor(d.key, tuple("b")), [2]);
        live.queryClient.setQueryData(queryKeyFor(d.key, tuple("a")), [3]);
      });
      await waitFor(() => expect(many.result.current[1]!.status).toBe("ready"));
      many.rerender();
      one.rerender();
      expect(reports.map((r) => r.params)).toEqual([tuple("b")]);
    } finally {
      slowResourceReportSink.register(null);
    }
  });

  it("useResource reports the settle of a read that waited", async () => {
    const d = descriptor();
    const reports: SlowResourceInfo[] = [];
    slowResourceReportSink.register((r) => {
      if (r.key === d.key) reports.push(r);
    });
    try {
      const live = createLiveStateHarness();
      const { result } = renderHook(() => useResource(d, tuple("a")), {
        wrapper: live.Wrapper,
      });
      expect(result.current.status).toBe("loading");
      expect(reports).toEqual([]);
      act(() => {
        live.queryClient.setQueryData(queryKeyFor(d.key, tuple("a")), [1]);
      });
      await waitFor(() => expect(reports).toHaveLength(1));
      expect(reports[0]!.params).toEqual(tuple("a"));
    } finally {
      slowResourceReportSink.register(null);
    }
  });

  // report-1797699264-kfafbm: a stat of a folder not there yet was refused
  // `missing` in 4 ms; the folder was created 91 s later and its first VALUE
  // was filed as a 91 s read with a person waiting. The refusal is the answer.
  it("settles a read at its refusal, and files nothing when a value lands later", async () => {
    const d = descriptor();
    const reports: SlowResourceInfo[] = [];
    slowResourceReportSink.register((r) => {
      if (r.key === d.key) reports.push(r);
    });
    const refuse = (
      live: ReturnType<typeof createLiveStateHarness>,
      n: string,
    ) =>
      act(() => {
        live.queryClient
          .getQueryCache()
          .find({ queryKey: queryKeyFor(d.key, tuple(n)) })!
          .setState({
            status: "error",
            error: new ResourceHttpError(
              d.key,
              422,
              "refused",
              undefined,
              "No such file or folder",
              "missing",
            ),
          });
      });
    try {
      const live = createLiveStateHarness();
      const one = renderHook(() => useResource(d, tuple("a")), {
        wrapper: live.Wrapper,
      });
      const many = renderHook(() => useResources(d, [tuple("b")]), {
        wrapper: live.Wrapper,
      });
      expect(one.result.current.status).toBe("loading");
      expect(reports).toEqual([]);
      refuse(live, "a");
      refuse(live, "b");
      await waitFor(() => expect(reports).toHaveLength(2));
      expect(reports.map((r) => r.params)).toEqual([tuple("a"), tuple("b")]);
      // The path appears: its value is no second settle.
      act(() => {
        live.queryClient.setQueryData(queryKeyFor(d.key, tuple("a")), [1]);
        live.queryClient.setQueryData(queryKeyFor(d.key, tuple("b")), [2]);
      });
      await waitFor(() => expect(one.result.current.status).toBe("ready"));
      await waitFor(() => expect(many.result.current[0]!.status).toBe("ready"));
      one.rerender();
      many.rerender();
      expect(reports).toHaveLength(2);
    } finally {
      slowResourceReportSink.register(null);
    }
  });

  // report-1798654581-y82yv5: a section was dropped as its value landed (before
  // the settle was seen) and shown again 42 s later: its 17 ms read was filed as
  // a 42 s one. A measurement ends with the observation it is of.
  describe("a tuple let go and observed again is measured from the later observation", () => {
    const collect = (d: ResourceDescriptor<number[], { n: string }>) => {
      const reports: SlowResourceInfo[] = [];
      slowResourceReportSink.register((r) => {
        if (r.key === d.key) reports.push(r);
      });
      return reports;
    };
    let clock = 0;
    beforeEach(() => {
      clock = 1_000;
      vi.spyOn(performance, "now").mockImplementation(() => clock);
    });
    afterEach(() => {
      slowResourceReportSink.register(null);
      vi.restoreAllMocks();
    });
    const land = (
      live: ReturnType<typeof createLiveStateHarness>,
      d: ResourceDescriptor<number[], { n: string }>,
      n: string,
    ) =>
      act(() => {
        live.queryClient.setQueryData(queryKeyFor(d.key, tuple(n)), [1]);
      });

    it("useResources: dropped from the list while loading, then listed again", async () => {
      const d = descriptor();
      const reports = collect(d);
      const live = createLiveStateHarness();
      const { rerender } = renderHook(
        ({ list }: { list: { n: string }[] }) =>
          useResources(d, list, { release: "now" }),
        { wrapper: live.Wrapper, initialProps: { list: [tuple("a")] } },
      );
      clock += 100;
      rerender({ list: [] });
      clock += 42_000;
      rerender({ list: [tuple("a")] });
      clock += 17;
      land(live, d, "a");
      await waitFor(() => expect(reports).toHaveLength(1));
      expect(reports[0]!.durationMs).toBe(17);
    });

    it("useResources: a slow wait after a reported one is reported too", async () => {
      const d = descriptor();
      const reports = collect(d);
      const live = createLiveStateHarness();
      const { rerender } = renderHook(
        ({ list }: { list: { n: string }[] }) =>
          useResources(d, list, { release: "now" }),
        { wrapper: live.Wrapper, initialProps: { list: [tuple("a")] } },
      );
      clock += 17;
      land(live, d, "a");
      await waitFor(() => expect(reports).toHaveLength(1));
      rerender({ list: [] });
      // `release: "now"` drops the cached value of a real sub.
      act(() =>
        live.queryClient.removeQueries({
          queryKey: queryKeyFor(d.key, tuple("a")),
        }),
      );
      clock += 42_000;
      rerender({ list: [tuple("a")] });
      clock += 3_000;
      land(live, d, "a");
      await waitFor(() => expect(reports).toHaveLength(2));
      expect(reports.map((r) => r.durationMs)).toEqual([17, 3_000]);
    });

    it("both hooks: a row off screen while loading, answered once it is back", async () => {
      const d = descriptor();
      const reports = collect(d);
      const live = createLiveStateHarness();
      const gate = createRowReadGate();
      function Row({ one, many }: { one: string; many: string }) {
        useResource(d, tuple(one));
        useResources(d, [tuple(many)]);
        return null;
      }
      act(() => gate.set(new Set(["row"])));
      render(
        <RowReadScope gate={gate} rowKey="row">
          <Row one="a" many="b" />
        </RowReadScope>,
        { wrapper: live.Wrapper },
      );
      clock += 100;
      act(() => gate.set(new Set()));
      clock += 42_000;
      act(() => gate.set(new Set(["row"])));
      clock += 17;
      land(live, d, "a");
      land(live, d, "b");
      await waitFor(() => expect(reports).toHaveLength(2));
      expect(reports.map((r) => r.durationMs)).toEqual([17, 17]);
    });

    it("both hooks: a value landing while the row is off screen is nobody's wait", async () => {
      const d = descriptor();
      const reports = collect(d);
      const live = createLiveStateHarness();
      const gate = createRowReadGate();
      const seen: string[] = [];
      function Row() {
        const one = useResource(d, tuple("a"));
        const [many] = useResources(d, [tuple("b")]);
        seen.push(`${one.status} ${many!.status}`);
        return null;
      }
      act(() => gate.set(new Set(["row"])));
      render(
        <RowReadScope gate={gate} rowKey="row">
          <Row />
        </RowReadScope>,
        { wrapper: live.Wrapper },
      );
      clock += 100;
      act(() => gate.set(new Set()));
      clock += 42_000;
      land(live, d, "a");
      land(live, d, "b");
      await waitFor(() => expect(seen.at(-1)).toBe("ready ready"));
      act(() => gate.set(new Set(["row"])));
      expect(reports).toEqual([]);
    });

    it("useResource: a skipped read is measured from when it has a subject", async () => {
      // Param-less: `null` and `{}` are the same canonical params object.
      const d: ResourceDescriptor<number[]> = {
        key: `test.use-resources.${seq++}`,
        schema: z.array(z.number()),
        validateParams: () => {},
      };
      registerResourceDescriptor(d as ResourceDescriptor<unknown>);
      const reports: SlowResourceInfo[] = [];
      slowResourceReportSink.register((r) => {
        if (r.key === d.key) reports.push(r);
      });
      const live = createLiveStateHarness();
      const { rerender } = renderHook(
        ({ skip }: { skip: boolean }) => useResource(d, skip ? null : {}),
        { wrapper: live.Wrapper, initialProps: { skip: true } },
      );
      clock += 42_000;
      rerender({ skip: false });
      clock += 3_000;
      act(() => {
        live.queryClient.setQueryData(queryKeyFor(d.key, {}), [1]);
      });
      await waitFor(() => expect(reports).toHaveLength(1));
      expect(reports[0]!.durationMs).toBe(3_000);
    });

    it("useResource: a change of params measures the new tuple on its own", async () => {
      const d = descriptor();
      const reports = collect(d);
      const live = createLiveStateHarness();
      const { rerender } = renderHook(
        ({ n }: { n: string }) => useResource(d, tuple(n)),
        { wrapper: live.Wrapper, initialProps: { n: "a" } },
      );
      clock += 17;
      land(live, d, "a");
      await waitFor(() => expect(reports).toHaveLength(1));
      clock += 42_000;
      rerender({ n: "b" });
      clock += 3_000;
      land(live, d, "b");
      await waitFor(() => expect(reports).toHaveLength(2));
      expect(reports.map((r) => [r.params, r.durationMs])).toEqual([
        [tuple("a"), 17],
        [tuple("b"), 3_000],
      ]);
    });
  });
});
