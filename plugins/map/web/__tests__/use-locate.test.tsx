import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { useLocate } from "../internal/use-locate";

// The locate-me control's state machine over the browser's watchPosition:
// nothing asked before a press, the first fix after a press centres, a press
// with a fix re-centres, a refusal stops the watch.

type Ok = (pos: GeolocationPosition) => void;
type Fail = (err: GeolocationPositionError) => void;

let ok: Ok | null = null;
let fail: Fail | null = null;
const watchPosition = vi.fn((s: Ok, e: Fail) => {
  ok = s;
  fail = e;
  return 1;
});
const clearWatch = vi.fn();

function fix(lat: number, lng: number): GeolocationPosition {
  return {
    coords: { latitude: lat, longitude: lng, accuracy: 10 },
  } as GeolocationPosition;
}

function error(code: number): GeolocationPositionError {
  return {
    code,
    PERMISSION_DENIED: 1,
    POSITION_UNAVAILABLE: 2,
    TIMEOUT: 3,
  } as GeolocationPositionError;
}

beforeEach(() => {
  ok = null;
  fail = null;
  watchPosition.mockClear();
  clearWatch.mockClear();
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: { watchPosition, clearWatch },
  });
});

afterEach(() => {
  // Unmounted while the browser still has a geolocation: the hook's own
  // cleanup calls `clearWatch`.
  cleanup();
  Reflect.deleteProperty(navigator, "geolocation");
});

describe("useLocate", () => {
  it("offers nothing when disabled", () => {
    const { result } = renderHook(() => useLocate(false));
    expect(result.current).toBeNull();
  });

  it("asks nothing before the first press", () => {
    const { result } = renderHook(() => useLocate(true));
    expect(result.current?.state).toEqual({ kind: "off" });
    expect(watchPosition).not.toHaveBeenCalled();
  });

  it("centres on the first fix after a press, and on each later press", () => {
    const { result } = renderHook(() => useLocate(true));
    const start = result.current!.centerRequest;
    act(() => result.current!.locate());
    expect(result.current!.state).toEqual({ kind: "locating" });
    act(() => ok!(fix(48.86, 2.35)));
    expect(result.current!.state).toEqual({
      kind: "located",
      fix: { position: { lat: 48.86, lng: 2.35 }, accuracyM: 10 },
    });
    expect(result.current!.centerRequest).toBe(start + 1);
    // A moving device updates the fix without moving the camera.
    act(() => ok!(fix(48.87, 2.36)));
    expect(result.current!.centerRequest).toBe(start + 1);
    act(() => result.current!.locate());
    expect(result.current!.centerRequest).toBe(start + 2);
    expect(watchPosition).toHaveBeenCalledTimes(1);
  });

  it("says denied and stops watching on a refusal; a press asks again", () => {
    const { result } = renderHook(() => useLocate(true));
    act(() => result.current!.locate());
    act(() => fail!(error(1)));
    expect(result.current!.state).toEqual({ kind: "denied" });
    expect(clearWatch).toHaveBeenCalledWith(1);
    act(() => result.current!.locate());
    expect(watchPosition).toHaveBeenCalledTimes(2);
  });

  it("fails in words with no fix, but keeps a fix it already has", () => {
    const { result } = renderHook(() => useLocate(true));
    act(() => result.current!.locate());
    act(() => fail!(error(3)));
    expect(result.current!.state.kind).toBe("failed");
    act(() => result.current!.locate());
    act(() => ok!(fix(1, 2)));
    act(() => fail!(error(2)));
    expect(result.current!.state.kind).toBe("located");
  });

  it("stops watching on unmount", () => {
    const { result, unmount } = renderHook(() => useLocate(true));
    act(() => result.current!.locate());
    unmount();
    expect(clearWatch).toHaveBeenCalledWith(1);
  });
});
