import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { PlayButton } from "../components/play-button";

afterEach(cleanup);

describe("PlayButton", () => {
  it("is Play at rest and Pause while playing, and toggles either way", () => {
    const onToggle = vi.fn();
    const { rerender } = render(
      <PlayButton playing={false} onToggle={onToggle} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    rerender(<PlayButton playing onToggle={onToggle} />);
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(onToggle).toHaveBeenCalledTimes(2);
  });

  it("names what Play starts, and still reads Pause while playing", () => {
    const { rerender } = render(
      <PlayButton playing={false} playLabel="Play all" onToggle={() => {}} />,
    );
    screen.getByRole("button", { name: "Play all" });
    rerender(<PlayButton playing playLabel="Play all" onToggle={() => {}} />);
    screen.getByRole("button", { name: "Pause" });
  });

  it("casts the playing shadow in place of the resting one", () => {
    const { rerender } = render(
      <PlayButton playing={false} onToggle={() => {}} />,
    );
    const classes = () => screen.getByRole("button").className.split(" ");
    expect(classes()).toContain("shadow-cast-primary-action");
    rerender(<PlayButton playing onToggle={() => {}} />);
    expect(classes()).toContain("shadow-cast-primary-action-playing");
    expect(classes()).not.toContain("shadow-cast-primary-action");
  });

  it("does nothing while disabled, and says so", () => {
    const onToggle = vi.fn();
    render(<PlayButton playing={false} disabled onToggle={onToggle} />);
    const button = screen.getByRole("button", { name: "Play" });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(button);
    expect(onToggle).not.toHaveBeenCalled();
    expect(button.className).not.toContain("hover:scale-105");
  });

  it("stays pending through an async toggle, whatever `disabled` does", async () => {
    let settle = () => {};
    const onToggle = vi.fn(
      () => new Promise<void>((resolve) => (settle = resolve)),
    );
    const view = (disabled: boolean) => (
      <PlayButton playing={false} disabled={disabled} onToggle={onToggle} />
    );
    const { rerender } = render(view(false));
    const button = screen.getByRole("button", { name: "Play" });
    const pending = () => button.getAttribute("aria-disabled");
    fireEvent.click(button);
    fireEvent.click(button);
    expect(onToggle).toHaveBeenCalledTimes(1);
    // The look comes a beat after the click (ui-kit's Button).
    await waitFor(() => expect(pending()).toBe("true"));
    rerender(view(true));
    rerender(view(false));
    expect(pending()).toBe("true");
    fireEvent.click(button);
    expect(onToggle).toHaveBeenCalledTimes(1);
    await act(async () => settle());
    await waitFor(() => expect(pending()).not.toBe("true"));
  });

  it("leaves the player's keys alone while disabled and focused", () => {
    render(<PlayButton playing={false} disabled onToggle={() => {}} />);
    const button = screen.getByRole("button", { name: "Play" });
    act(() => button.focus());
    // false: something prevented the key, which a shortcut then skips.
    for (const key of ["1", "Enter", " ", "ArrowLeft"])
      expect(fireEvent.keyDown(button, { key })).toBe(true);
  });

  it("holds the ring's room at rest and while playing", () => {
    const { container, rerender } = render(
      <PlayButton playing={false} ring onToggle={() => {}} />,
    );
    expect(container.querySelector(".halo")).not.toBeNull();
    rerender(<PlayButton playing ring onToggle={() => {}} />);
    expect(container.querySelector(".halo-ring")?.className).toContain(
      "outline-primary/22",
    );
  });
});
