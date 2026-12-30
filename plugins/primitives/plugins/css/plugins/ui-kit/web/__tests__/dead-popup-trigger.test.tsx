import type { ComponentProps, ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../components/ui/popover";
import { WithTooltip } from "../components/ui/tooltip";
import { ControlSizeProvider } from "../theme/control-size";

/**
 * A trigger whose root drops the props merged onto it opens nothing. It is
 * reported when it mounts; a root that forwards them is not.
 */

const reported = vi.fn<(error: unknown) => void>();
const original = globalThis.reportError;

beforeEach(() => {
  reported.mockClear();
  globalThis.reportError = reported;
});
afterEach(() => {
  cleanup();
  globalThis.reportError = original;
});

function reportedNames(): string[] {
  return reported.mock.calls.map(([error]) => (error as Error).name);
}

function Subject({ trigger }: { trigger: ReactElement }) {
  return (
    <Popover>
      <PopoverTrigger render={trigger} />
      <PopoverContent>panel</PopoverContent>
    </Popover>
  );
}

const providerRooted = (
  <ControlSizeProvider size="xs">
    <button>Tag</button>
  </ControlSizeProvider>
);

function DropsItsProps() {
  return <button>Tag</button>;
}

function ForwardsItsProps(props: ComponentProps<"button">) {
  return (
    <ControlSizeProvider size="xs">
      <button {...props}>Tag</button>
    </ControlSizeProvider>
  );
}

describe("a popup trigger whose root drops its props", () => {
  it("is reported when the root is a context provider", () => {
    const view = render(<Subject trigger={providerRooted} />);
    expect(reportedNames()).toEqual(["DeadPopupTriggerError"]);
    expect(String(reported.mock.calls[0]?.[0])).toContain(
      "<ControlSizeProvider>",
    );
    // The button is still drawn: the fault does not take the page down.
    view.getByRole("button", { name: "Tag" });
  });

  it("is reported when the root is a component that ignores its props", () => {
    render(<Subject trigger={<DropsItsProps />} />);
    expect(reportedNames()).toEqual(["DeadPopupTriggerError"]);
  });

  it("is reported once, however often it renders", () => {
    const view = render(<Subject trigger={providerRooted} />);
    view.rerender(<Subject trigger={providerRooted} />);
    expect(reported).toHaveBeenCalledTimes(1);
  });

  it("is reported for a menu too", () => {
    render(
      <DropdownMenu>
        <DropdownMenuTrigger render={providerRooted} />
        <DropdownMenuContent>rows</DropdownMenuContent>
      </DropdownMenu>,
    );
    expect(reportedNames()).toEqual(["DeadPopupTriggerError"]);
  });
});

describe("a popup trigger that reaches its element", () => {
  it("opens, unreported, from a provider inside a forwarding component", () => {
    const view = render(<Subject trigger={<ForwardsItsProps />} />);
    fireEvent.click(view.getByRole("button", { name: "Tag" }));
    expect(view.queryByText("panel")).not.toBeNull();
    expect(reported).not.toHaveBeenCalled();
  });

  it("is not reported without a render element, nor under a tooltip", () => {
    const view = render(
      <Popover>
        <WithTooltip content="tip">
          <PopoverTrigger>Tag</PopoverTrigger>
        </WithTooltip>
        <PopoverContent>panel</PopoverContent>
      </Popover>,
    );
    fireEvent.pointerEnter(view.getByRole("button", { name: "Tag" }));
    expect(reported).not.toHaveBeenCalled();
  });
});
