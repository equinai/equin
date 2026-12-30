import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import {
  TooltipProvider,
  WithTooltip,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { Spinner } from "../internal/spinner";

/** A spinner forwards what it is handed, so a tooltip over one opens. */

afterEach(cleanup);

describe("a tooltip over a spinner", () => {
  for (const shape of ["glyph", "ring"] as const) {
    it(`opens over the ${shape}`, () => {
      const { container, queryByText } = render(
        <TooltipProvider delay={0}>
          <WithTooltip content="Saving…">
            <Spinner shape={shape} className="icon-auto" />
          </WithTooltip>
        </TooltipProvider>,
      );
      const spinner = container.querySelector(".animate-spin")!;
      act(() => {
        fireEvent.pointerEnter(spinner, { pointerType: "mouse" });
        fireEvent.mouseEnter(spinner);
        fireEvent.mouseMove(spinner);
      });
      expect(queryByText("Saving…")).not.toBeNull();
    });
  }
});
