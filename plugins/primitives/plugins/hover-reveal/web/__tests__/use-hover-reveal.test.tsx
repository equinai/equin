import { useState } from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { expect, it } from "vitest";
import { useHoverReveal } from "../internal/use-hover-reveal";

function Strip() {
  const { revealed, groupProps } = useHoverReveal();
  const [tabs, setTabs] = useState(["a", "b"]);
  return (
    <div data-testid="strip" data-revealed={revealed} {...groupProps}>
      {tabs.map((t) => (
        <button
          key={t}
          onClick={() => setTabs((all) => all.filter((x) => x !== t))}
        >
          {t}
        </button>
      ))}
    </div>
  );
}

const revealed = () => screen.getByTestId("strip").dataset["revealed"];

it("ends the reveal when the focused control is removed", async () => {
  render(<Strip />);
  const a = screen.getByText("a");
  fireEvent.keyDown(document.body, { key: "Tab" });
  act(() => a.focus());
  await waitFor(() => expect(revealed()).toBe("true"));
  fireEvent.click(a);
  await waitFor(() => expect(revealed()).toBe("false"));
});

it("keeps the reveal when another control is removed", async () => {
  render(<Strip />);
  fireEvent.keyDown(document.body, { key: "Tab" });
  act(() => screen.getByText("a").focus());
  await waitFor(() => expect(revealed()).toBe("true"));
  fireEvent.click(screen.getByText("b"));
  await waitFor(() => expect(screen.queryByText("b")).toBeNull());
  expect(revealed()).toBe("true");
});
