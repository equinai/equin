import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { MenuItemForm } from "@plugins/primitives/plugins/action-presentation/plugins/action-form/web";
import {
  DropdownMenu,
  DropdownMenuContent,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { IconButton } from "../components/icon-button";
import { PrimaryActionLook } from "../components/primary-action-look";

afterEach(cleanup);

const play = symbol("play-arrow");

describe("PrimaryActionLook — the slot owns the round button", () => {
  it("draws a plain IconButton as the round, filled, raised lg button", () => {
    render(
      <PrimaryActionLook>
        <IconButton icon={play} label="Play" />
      </PrimaryActionLook>,
    );
    const cls = screen.getByRole("button", { name: "Play" }).className;
    expect(cls).toContain("rounded-full");
    // Every part of the paint is a theme token (defaults: the accent disc).
    expect(cls).toContain("bg-primary-action");
    expect(cls).toContain("text-primary-action-foreground");
    expect(cls).toContain("shadow-cast-primary-action");
    expect(cls).toContain("control-icon-primary-action");
    expect(cls).toContain("border-edge-primary-action");
    expect(cls).toContain(":size-primary-action-icon");
    // The tokens replace the default variant's paint and the density's box.
    expect(cls.split(" ")).not.toContain("bg-primary");
    expect(cls.split(" ")).not.toContain("text-primary-foreground");
    expect(cls.split(" ")).not.toContain("control-icon-lg");
    expect(cls).not.toContain(":size-control-icon-lg");
    expect(cls.split(" ")).not.toContain("border");
    expect(cls.split(" ")).not.toContain("[a]:hover:bg-primary/80");
  });

  it("overrides a variant the action asked for", () => {
    render(
      <PrimaryActionLook>
        <IconButton icon={play} label="Play" variant="ghost" />
      </PrimaryActionLook>,
    );
    const cls = screen.getByRole("button", { name: "Play" }).className;
    expect(cls).toContain("bg-primary-action");
    expect(cls).not.toContain("hover:bg-hover-fill");
  });

  it("leaves an IconButton outside it a ghost", () => {
    render(<IconButton icon={play} label="Play" />);
    const cls = screen.getByRole("button", { name: "Play" }).className;
    expect(cls).not.toContain("rounded-full");
    expect(cls).not.toContain("bg-primary");
  });

  it("keeps a destructive menu item destructive", () => {
    render(
      <PrimaryActionLook>
        <DropdownMenu open>
          <DropdownMenuContent>
            <MenuItemForm>
              <IconButton icon={play} label="Delete" variant="destructive" />
            </MenuItemForm>
          </DropdownMenuContent>
        </DropdownMenu>
      </PrimaryActionLook>,
    );
    const item = screen.getByRole("menuitem", { name: "Delete" });
    expect(item.getAttribute("data-variant")).toBe("destructive");
  });
});
