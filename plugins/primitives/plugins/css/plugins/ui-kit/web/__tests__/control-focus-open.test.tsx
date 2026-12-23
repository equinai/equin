import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import {
  Tooltip,
  TooltipCardContent,
  TooltipProvider,
  TooltipTrigger,
} from "../components/ui/tooltip";
import { useControlFocusOpen } from "../components/ui/use-control-focus-open";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function Mark({ enabled = true }: { enabled?: boolean }) {
  const { root, trigger } = useControlFocusOpen({ enabled });
  return (
    <Tooltip {...root}>
      <TooltipTrigger render={<span>mark</span>} {...trigger} />
      <TooltipCardContent>told</TooltipCardContent>
    </Tooltip>
  );
}

const show = (enabled?: boolean) =>
  render(
    <TooltipProvider>
      <div role="button" tabIndex={0} aria-label="row">
        <Mark enabled={enabled} />
        <button type="button">inside</button>
      </div>
      <button type="button">after</button>
    </TooltipProvider>,
  );

/** jsdom does not decide `:focus-visible`: say whether the focus came by key. */
function byKeyboard(yes: boolean) {
  const real = Element.prototype.matches;
  vi.spyOn(Element.prototype, "matches").mockImplementation(function (
    this: Element,
    selector: string,
  ) {
    return selector === ":focus-visible" ? yes : real.call(this, selector);
  });
}
/** Whether the card is open: a closing one stays in the page for its exit. */
const told = () =>
  document.querySelector('[data-slot="tooltip-card"][data-open]') !== null;
const focus = (name: string) =>
  act(async () => screen.getByRole("button", { name }).focus());

describe("useControlFocusOpen", () => {
  it("opens while the control around the trigger has the keyboard focus", async () => {
    byKeyboard(true);
    show();
    expect(told()).toBe(false);
    await focus("row");
    expect(told()).toBe(true);
    await focus("after");
    expect(told()).toBe(false);
  });

  it("stays shut on a click's focus, and on focus inside the control", async () => {
    byKeyboard(false);
    show();
    await focus("row");
    expect(told()).toBe(false);
    vi.restoreAllMocks();
    byKeyboard(true);
    await focus("inside");
    expect(told()).toBe(false);
  });

  it("does nothing when not enabled", async () => {
    byKeyboard(true);
    show(false);
    await focus("row");
    expect(told()).toBe(false);
  });
});
