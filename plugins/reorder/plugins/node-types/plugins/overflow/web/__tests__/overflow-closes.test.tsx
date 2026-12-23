import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { IconButton } from "@plugins/primitives/plugins/icon-button/web";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { ActionMenu } from "@plugins/primitives/plugins/action-presentation/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { OverflowBox } from "../components/overflow-box";

/**
 * The `⋯` panel closes the way a menu does: once an action ran, or an item was
 * picked in a menu opened from it. What is used in place, or more than once,
 * keeps it open.
 */

const icon = symbol("close");

afterEach(cleanup);

function more(): HTMLElement {
  return screen.getByRole("button", { name: "More" });
}

function isOpen(): boolean {
  return more().getAttribute("aria-expanded") === "true";
}

/** The members beside a second action (a lone member stays inline), panel open. */
function openPanel(member: ReactNode): void {
  render(
    <OverflowBox payload={{}} editMode={false}>
      {member}
      <IconButton icon={icon} label="Other" />
    </OverflowBox>,
  );
  fireEvent.click(more());
  expect(isOpen()).toBe(true);
}

function row(name: string): HTMLElement {
  return screen.getByRole("button", { name });
}

function Menu({ nested = false }: { nested?: boolean }): ReactNode {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<IconButton icon={icon} label="Move to…" />}
      />
      <DropdownMenuContent>
        <DropdownMenuItem>Alpha</DropdownMenuItem>
        <DropdownMenuCheckboxItem checked={false}>
          Toggle
        </DropdownMenuCheckboxItem>
        <DropdownMenuSub defaultOpen={nested}>
          <DropdownMenuSubTrigger>Deeper</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuItem>Nested</DropdownMenuItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

describe("the ⋯ panel after an action", () => {
  it("closes once a plain action ran, and focus goes back to the ⋯", () => {
    const onClick = vi.fn();
    openPanel(<IconButton icon={icon} label="Move to top" onClick={onClick} />);
    row("Move to top").focus();
    fireEvent.click(row("Move to top"));
    expect(onClick).toHaveBeenCalledOnce();
    expect(isOpen()).toBe(false);
    expect(document.activeElement).toBe(more());
  });

  it("closes from a row of a menu the panel took in", () => {
    openPanel(
      <ActionMenu
        icon={icon}
        label="Page actions"
        groups={[<IconButton key="d" icon={icon} label="Duplicate" />]}
      />,
    );
    fireEvent.click(row("Duplicate"));
    expect(isOpen()).toBe(false);
  });

  it("stays open for a repeated action and a toggle", () => {
    openPanel(
      <>
        <IconButton icon={icon} label="Move down 5" repeats />
        <IconButton icon={icon} label="Mute" pressed={false} />
      </>,
    );
    fireEvent.click(row("Move down 5"));
    fireEvent.click(row("Mute"));
    expect(isOpen()).toBe(true);
  });

  it("closes with the menu opened from it when an item is picked", async () => {
    openPanel(<Menu />);
    fireEvent.click(row("Move to…"));
    const item = await screen.findByText("Alpha");
    expect(isOpen()).toBe(true);
    fireEvent.click(item);
    await waitFor(() => expect(isOpen()).toBe(false));
  });

  it("closes when an item of a submenu is picked", async () => {
    openPanel(<Menu nested />);
    fireEvent.click(row("Move to…"));
    fireEvent.click(await screen.findByText("Nested"));
    await waitFor(() => expect(isOpen()).toBe(false));
  });

  it("stays open when that menu is toggled or dismissed with Escape", async () => {
    openPanel(<Menu />);
    fireEvent.click(row("Move to…"));
    const toggle = await screen.findByText("Toggle");
    fireEvent.click(toggle);
    expect(isOpen()).toBe(true);
    fireEvent.keyDown(toggle, { key: "Escape" });
    await waitFor(() => expect(screen.queryByText("Toggle")).toBeNull());
    expect(isOpen()).toBe(true);
  });

  it("stays open for what is pressed inside a popover opened from it", async () => {
    openPanel(
      <Popover>
        <PopoverTrigger render={<IconButton icon={icon} label="Details" />} />
        <PopoverContent>
          <IconButton icon={icon} label="Inside" />
        </PopoverContent>
      </Popover>,
    );
    fireEvent.click(row("Details"));
    fireEvent.click(await screen.findByRole("button", { name: "Inside" }));
    expect(isOpen()).toBe(true);
  });
});
