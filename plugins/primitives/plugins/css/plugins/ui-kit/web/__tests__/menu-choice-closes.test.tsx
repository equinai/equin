import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";

/**
 * Picking one choice of a radio group is the whole job, so it closes the menu;
 * a checkbox item keeps it open, since several may be toggled in one visit.
 */

afterEach(cleanup);

function renderMenu() {
  const onOpenChange = vi.fn();
  const onPick = vi.fn();
  const onToggle = vi.fn();
  render(
    <DropdownMenu defaultOpen onOpenChange={onOpenChange}>
      <DropdownMenuTrigger>menu</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuRadioGroup value={null} onValueChange={onPick}>
          <DropdownMenuRadioItem value="a">Alpha</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value={null}>None</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuCheckboxItem checked={false} onCheckedChange={onToggle}>
          Toggle
        </DropdownMenuCheckboxItem>
      </DropdownMenuContent>
    </DropdownMenu>,
  );
  return { onOpenChange, onPick, onToggle };
}

describe("a menu's choice rows", () => {
  it("closes on a radio pick", async () => {
    const { onOpenChange, onPick } = renderMenu();
    fireEvent.click(await screen.findByText("Alpha"));
    expect(onPick.mock.calls[0]?.[0]).toBe("a");
    await waitFor(() =>
      expect(onOpenChange.mock.calls.at(-1)?.[0]).toBe(false),
    );
  });

  it("stays open on a checkbox toggle", async () => {
    const { onOpenChange, onToggle } = renderMenu();
    fireEvent.click(await screen.findByText("Toggle"));
    expect(onToggle).toHaveBeenCalledOnce();
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});
