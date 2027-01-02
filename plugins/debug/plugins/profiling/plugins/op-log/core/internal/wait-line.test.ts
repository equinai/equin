import { describe, expect, test } from "bun:test";
import {
  compareInLine,
  linePosition,
  linePositionText,
  waitersAhead,
  waitLineOf,
  yieldsTo,
  type LineOp,
} from "./wait-line";

const at = (s: number): string =>
  new Date(1_800_000_000_000 + s * 1000).toISOString();
const op = (
  kind: LineOp["kind"],
  wait: NonNullable<LineOp["openWait"]>["kind"] | null,
  startedS: number,
  lane: LineOp["lane"] = "background",
  priority?: "normal" | "low",
  promotedS?: number,
): LineOp => ({
  kind,
  lane,
  grantedAt: null,
  openWait: wait
    ? {
        kind: wait,
        startedAt: at(startedS),
        ...(priority === undefined ? {} : { priority }),
        ...(promotedS === undefined ? {} : { promotedAt: at(promotedS) }),
      }
    : null,
});

describe("waitersAhead", () => {
  test("a script waiting for its browser's slot is in the e2e line, a heavy one not started yet in the cpu line", () => {
    const e2e = op("e2e", "host-grant", 1);
    const build = op("build", "host-grant", 1);
    const check = op("check", "host-grant", 2);
    const browser: LineOp = {
      ...op("script", "host-grant", 3),
      grantedAt: at(0),
    };
    const heavy = op("script", "host-grant", 4);
    const all = [e2e, build, check, browser, heavy];
    expect(waitersAhead(browser, all)).toBe(1);
    expect(waitersAhead(heavy, all)).toBe(2);
  });

  test("counts the ops of the same line that started waiting earlier", () => {
    const a = op("build", "host-grant", 1);
    const b = op("check", "host-grant", 2);
    const c = op("test", "host-grant", 3);
    const all = [c, a, b];
    expect(waitersAhead(a, all)).toBe(0);
    expect(waitersAhead(b, all)).toBe(1);
    expect(waitersAhead(c, all)).toBe(2);
  });

  test("other lines do not count: another lane, the e2e pool, another wait", () => {
    const me = op("build", "host-grant", 10);
    const all = [
      me,
      op("build", "host-grant", 1, "interactive"),
      op("e2e", "host-grant", 2),
      op("push", "push-mutex", 3),
      op("build", null, 4),
    ];
    expect(waitersAhead(me, all)).toBe(0);
  });

  test("a wait that is no first-come line has no position", () => {
    expect(waitersAhead(op("build", "build-lock", 1), [])).toBeNull();
    expect(waitersAhead(op("check", "in-flight", 1), [])).toBeNull();
    expect(waitersAhead(op("build", null, 1), [])).toBeNull();
    expect(waitLineOf(op("push", "push-mutex", 1))).toBe("push-mutex");
  });
});

describe("priority classes", () => {
  // 2026-12-01 (task-1796149454-inf5k0): a sidequest test read "next in line"
  // for an hour while later main-track ops took every freed slot.
  test("a low op is placed among low ops only, and told how many normal ops go first", () => {
    const low = op("test", "host-grant", 1, "background", "low");
    const all = [
      low,
      op("build", "host-grant", 5, "background", "normal"),
      op("check", "host-grant", 6, "interactive", "normal"),
      op("test", "host-grant", 7),
      op("test", "host-grant", 8, "background", "low"),
      op("e2e", "host-grant", 9, "background", "normal"),
    ];
    expect(waitersAhead(low, all)).toBe(0);
    // Every lane of the cpu pool counts (the demand gate is per pool); the
    // e2e pool and a later low op do not.
    expect(yieldsTo(low, all)).toEqual({
      promoted: false,
      normalWaiting: 3,
    });
    // A normal op is not placed behind a low one that queued earlier.
    expect(waitersAhead(all[1] as LineOp, all)).toBe(0);
    expect(yieldsTo(all[1] as LineOp, all)).toBeNull();
  });

  test("a promoted low op counts as a normal one for the low ops behind it", () => {
    const promoted = op("test", "host-grant", 1, "background", "low", 900);
    const later = op("build", "host-grant", 2, "background", "low");
    expect(yieldsTo(promoted, [promoted, later])).toEqual({
      promoted: true,
      since: at(900),
    });
    expect(yieldsTo(later, [promoted, later])).toMatchObject({
      normalWaiting: 1,
    });
  });
});

describe("the push mutex is one line, in the order it serves", () => {
  const push = (at: number, priority?: "normal" | "low", promoted?: number) =>
    op("push", "push-mutex", at, "interactive", priority, promoted);

  test("a sidequest push goes after every main-track one, later ones too", () => {
    const low = push(1, "low");
    const main = push(5, "normal");
    // An older CLI's wait names no priority: normal.
    const old = push(6);
    const all = [low, old, main];
    expect([...all].sort(compareInLine)).toEqual([main, old, low]);
    expect(all.map((o) => waitersAhead(o, all))).toEqual([2, 1, 0]);
    expect(linePositionText(linePosition(low, all))).toBe(" · 3rd in line");
  });

  test("sidequest pushes keep their arrival order among themselves", () => {
    const first = push(1, "low");
    const second = push(2, "low");
    expect(waitersAhead(second, [second, first])).toBe(1);
    expect(waitersAhead(first, [second, first])).toBe(0);
  });

  test("a promoted one no longer yields", () => {
    const promoted = push(1, "low", 900);
    const main = push(5, "normal");
    const low = push(2, "low");
    const all = [low, main, promoted];
    expect([...all].sort(compareInLine)).toEqual([promoted, main, low]);
  });

  test("the one landing is in no line", () => {
    const landing = op("push", null, 0, "interactive");
    const waiting = push(5, "low");
    expect(waitersAhead(waiting, [landing, waiting])).toBe(0);
    expect([landing, waiting].sort(compareInLine)).toEqual([waiting, landing]);
  });
});

describe("linePositionText", () => {
  const plain = (ahead: number | null) => ({ ahead, yields: null });
  test("reads as a place in line", () => {
    expect(linePositionText(null)).toBe("");
    expect(linePositionText(plain(null))).toBe("");
    expect(linePositionText(plain(0))).toBe(" · next in line");
    expect(linePositionText(plain(1))).toBe(" · 2nd in line");
    expect(linePositionText(plain(2))).toBe(" · 3rd in line");
    expect(linePositionText(plain(3))).toBe(" · 4th in line");
    expect(linePositionText(plain(10))).toBe(" · 11th in line");
    expect(linePositionText(plain(20))).toBe(" · 21st in line");
  });

  test("a low op says what it yields to, and until when", () => {
    const low = op("test", "host-grant", 1, "background", "low");
    const all = [low, op("build", "host-grant", 5)];
    expect(linePositionText(linePosition(low, all))).toBe(
      " · next in line of the low-priority ops; 1 main-track op waiting goes first until its low-priority wait runs out, then it competes with them",
    );
    const promoted = op("test", "host-grant", 1, "background", "low", 900);
    expect(linePositionText(linePosition(promoted, [promoted]))).toBe(
      " · next in line of the low-priority ops, competing with main-track ops since 08:15 UTC",
    );
  });
});
