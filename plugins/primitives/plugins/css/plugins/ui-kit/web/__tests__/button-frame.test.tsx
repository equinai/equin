import { describe, it, expect, afterEach } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { Button } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";

afterEach(cleanup);

// jsdom evaluates no stylesheet, so these pin the class contract the frame
// tokens ride on (palette `frameBorder` / `frameHoverBorder` /
// `frameForeground`, shape `borderFrame`).
describe("frame button", () => {
  it("wears the frame tokens, its width in place of the base `border`", () => {
    const { getByRole } = render(<Button variant="frame">History</Button>);
    const cls = getByRole("button").className.split(" ");
    expect(cls).toContain("hairline-frame");
    expect(cls).not.toContain("border");
    expect(cls).toContain("border-(color:--frame-edge)");
    expect(cls).toContain("text-frame-foreground");
    expect(cls).toContain("hover:[--frame-edge:var(--frame-hover-border)]");
  });

  it("wears the pressed hairline in every state", () => {
    const { getByRole } = render(
      <Button variant="frame" pressed>
        Pages
      </Button>,
    );
    const cls = getByRole("button").className.split(" ");
    expect(cls).toContain("border-pressed-border");
    expect(cls).not.toContain("border-(color:--frame-edge)");
  });

  it("keeps a caller's own edge colour in every state", () => {
    const { getByRole } = render(
      <Button variant="frame" className="border-primary/45">
        Demo
      </Button>,
    );
    const cls = getByRole("button").className.split(" ");
    expect(cls).toContain("border-primary/45");
    expect(cls).not.toContain("border-(color:--frame-edge)");
    expect(cls.some((c) => /^(hover|aria-expanded):border-/.test(c))).toBe(
      false,
    );
  });

  it("leaves every other variant's base `border` alone", () => {
    const { getByRole } = render(<Button variant="outline">Save</Button>);
    const cls = getByRole("button").className.split(" ");
    expect(cls).toContain("border");
    expect(cls).not.toContain("hairline-frame");
  });
});
