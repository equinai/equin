import { describe, it, expect, afterEach } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { Button } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";

afterEach(cleanup);

// jsdom evaluates no stylesheet, so this pins the class contract: a primary
// fill publishes the text tones as steps of its own ink, beside its ink.
describe("text tones on a filled button", () => {
  const classes = (ui: React.ReactElement) =>
    render(ui).getByRole("button").className.split(" ");

  it("the default variant publishes them and keeps its ink", () => {
    const cls = classes(<Button>Save</Button>);
    expect(cls).toContain("tones-on-primary");
    expect(cls).toContain("text-primary-foreground");
  });

  it("so does a pressed secondary, which takes the primary fill", () => {
    const cls = classes(
      <Button variant="secondary" pressed>
        Am
      </Button>,
    );
    expect(cls).toContain("tones-on-primary");
    expect(cls).toContain("text-primary-foreground");
  });

  it("a variant with no primary fill keeps the palette's tones", () => {
    expect(classes(<Button variant="outline">Save</Button>)).not.toContain(
      "tones-on-primary",
    );
  });
});
