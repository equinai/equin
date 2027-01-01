import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Part } from "../internal/parts";

/**
 * `Part.Card activation`: the card's one button is its direct child, beside
 * the body, so a control in the body is never nested in it and its click never
 * reaches it. What the pointer hits (the body lets clicks through but for its
 * controls), the hover look and the ring are CSS, which jsdom does not load:
 * `jukebox/listen/e2e/station-card.ts` drives them in a browser.
 */
afterEach(cleanup);

describe("Part.Card activation", () => {
  it("opens from a named button beside the body", () => {
    const open = vi.fn();
    render(
      <Part.Card activation={{ label: "Jazz", to: { open, href: () => "/j" } }}>
        words
      </Part.Card>,
    );
    const hit = screen.getByRole("button", { name: "Jazz" });
    expect(hit.closest(".part-region")).toBeNull();
    expect(hit.parentElement?.hasAttribute("data-activates")).toBe(true);
    fireEvent.click(hit);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("does not hear a control in the body", () => {
    const open = vi.fn();
    const play = vi.fn();
    render(
      <Part.Card activation={{ label: "Jazz", to: open }}>
        <button type="button" onClick={play}>
          Play
        </button>
      </Part.Card>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    expect(play).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
  });

  it("draws no button on a plain card, and refuses a head beside one", () => {
    const { container } = render(<Part.Card>words</Part.Card>);
    expect(container.querySelector("button")).toBeNull();
    expect(container.querySelector("[data-activates]")).toBeNull();
    const activation = { label: "Jazz", to: () => {} };
    const refused = [
      // @ts-expect-error a card with a head is not one control
      <Part.Card key="head" title="Jazz" activation={activation} />,
      // @ts-expect-error nor one whose body runs edge to edge
      <Part.Card key="fill" layout="fill" activation={activation} />,
    ];
    expect(refused).toHaveLength(2);
  });
});
