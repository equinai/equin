import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { DEFERRED_ATTR } from "../../core";
import { MountWhenNear } from "../internal/mount-when-near";

let deliver: (isIntersecting: boolean) => void = () => {};

class FakeIntersectionObserver {
  constructor(cb: IntersectionObserverCallback) {
    deliver = (isIntersecting) => {
      const entry = { isIntersecting } as unknown as IntersectionObserverEntry;
      act(() => cb([entry], this as unknown as IntersectionObserver));
    };
  }
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

beforeEach(() => {
  vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("MountWhenNear", () => {
  const mount = () => {
    const { container } = render(
      <MountWhenNear deferredHeight="18rem">
        <p>chart</p>
      </MountWhenNear>,
    );
    const box = container.firstElementChild as HTMLElement;
    return () => ({
      busy: box.getAttribute("aria-busy"),
      deferred: box.hasAttribute(DEFERRED_ATTR),
      height: box.style.height,
      text: box.textContent,
    });
  };

  it("is loading until observed, deferred while far, neither once mounted", () => {
    const state = mount();
    expect(state()).toEqual({
      busy: "true",
      deferred: false,
      height: "18rem",
      text: "",
    });
    deliver(false);
    expect(state()).toEqual({
      busy: null,
      deferred: true,
      height: "18rem",
      text: "",
    });
    deliver(true);
    expect(state()).toEqual({
      busy: null,
      deferred: false,
      height: "",
      text: "chart",
    });
  });

  it("a box near at its first observation is never deferred", () => {
    const state = mount();
    deliver(true);
    expect(state()).toMatchObject({ deferred: false, text: "chart" });
  });
});
