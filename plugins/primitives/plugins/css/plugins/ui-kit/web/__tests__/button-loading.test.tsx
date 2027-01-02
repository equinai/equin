import { describe, it, expect, afterEach, vi } from "vitest";
import { cleanup, render, fireEvent, waitFor, act } from "@testing-library/react";
import { Button } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";

afterEach(cleanup);

function spinner(root: HTMLElement) {
  return root.querySelector("svg.animate-spin");
}

describe("Button loading", () => {
  it("explicit `loading` shows a spinner and disables the button", async () => {
    const { getByRole } = render(<Button loading>Save</Button>);
    const btn = getByRole("button") as HTMLButtonElement;
    expect(btn.getAttribute("data-loading")).toBe("true");
    await waitFor(() => expect(btn.disabled).toBe(true));
    expect(spinner(btn)).not.toBeNull();
    // Text buttons keep their label alongside the spinner.
    expect(btn.textContent).toContain("Save");
  });

  it("not loading by default: no spinner, enabled", () => {
    const { getByRole } = render(<Button>Save</Button>);
    const btn = getByRole("button") as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
    expect(btn.getAttribute("data-loading")).toBeNull();
    expect(spinner(btn)).toBeNull();
  });

  it("icon-sized buttons replace their glyph with the spinner while loading", async () => {
    const { getByRole } = render(
      <Button aspect="icon" loading aria-label="refresh">
        <svg data-testid="glyph" />
      </Button>,
    );
    const btn = getByRole("button");
    await waitFor(() => expect(spinner(btn)).not.toBeNull());
    expect(btn.querySelector('[data-testid="glyph"]')).toBeNull();
  });

  it("auto-pending: an async onClick disables + spins until it settles", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const onClick = () => gate;

    const { getByRole } = render(<Button onClick={onClick}>Go</Button>);
    const btn = getByRole("button") as HTMLButtonElement;

    expect(btn.disabled).toBe(false);

    fireEvent.click(btn);

    // Refused from the click on, drawn after the delay.
    expect(btn.getAttribute("data-loading")).toBe("true");
    expect(btn.disabled).toBe(false);
    expect(spinner(btn)).toBeNull();
    await waitFor(() => expect(btn.disabled).toBe(true));
    expect(spinner(btn)).not.toBeNull();

    await act(async () => {
      release();
      await gate;
    });

    // Settling clears pending.
    await waitFor(() => expect(btn.disabled).toBe(false));
    expect(spinner(btn)).toBeNull();
  });

  it("a void-returning onClick never enters the pending state", () => {
    const onClick = () => {};
    const { getByRole } = render(<Button onClick={onClick}>Go</Button>);
    const btn = getByRole("button") as HTMLButtonElement;
    fireEvent.click(btn);
    expect(btn.disabled).toBe(false);
    expect(spinner(btn)).toBeNull();
  });

  it("a quick action never draws the loading look", async () => {
    const drawn: boolean[] = [];
    const { getByRole } = render(
      <Button onClick={() => Promise.resolve()}>Go</Button>,
    );
    const btn = getByRole("button") as HTMLButtonElement;
    const watch = new MutationObserver(() =>
      drawn.push(btn.disabled || spinner(btn) !== null),
    );
    watch.observe(btn, { attributes: true, childList: true, subtree: true });
    fireEvent.click(btn);
    await act(() => new Promise((done) => setTimeout(done, 200)));
    watch.disconnect();
    expect(btn.getAttribute("data-loading")).toBeNull();
    expect(drawn).not.toContain(true);
  });

  it("refuses a second click from the first one on, parent and form included", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const onClick = vi.fn(() => gate);
    const onParent = vi.fn();
    const onSubmit = vi.fn((e: { preventDefault(): void }) =>
      e.preventDefault(),
    );
    const { getByRole } = render(
      <form onSubmit={onSubmit} onClick={onParent}>
        <Button type="submit" onClick={onClick}>
          Go
        </Button>
      </form>,
    );
    const btn = getByRole("button");
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onParent).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledTimes(1);

    await act(async () => {
      release();
      await gate;
    });
    fireEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it("`loading` with no onClick still refuses the submit", () => {
    const onSubmit = vi.fn();
    const { getByRole } = render(
      <form onSubmit={onSubmit}>
        <Button type="submit" loading>
          Save
        </Button>
      </form>,
    );
    fireEvent.click(getByRole("button"));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("a picture button lays the spinner after its picture", async () => {
    const { getByRole } = render(
      <Button aspect="picture" loading aria-label="Play">
        <img alt="" />
      </Button>,
    );
    const btn = getByRole("button");
    await waitFor(() => expect(spinner(btn)).not.toBeNull());
    expect(btn.firstElementChild?.tagName).toBe("IMG");
  });
});
