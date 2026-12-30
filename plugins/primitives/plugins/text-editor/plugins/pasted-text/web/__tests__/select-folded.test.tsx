import { afterEach, expect, test } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { PluginProvider } from "@plugins/framework/plugins/web-sdk/core";
import { PastedTextBlock } from "../components/pasted-text-block";

afterEach(() => {
  window.getSelection()?.removeAllRanges();
  cleanup();
});

const editing = {
  onChange: () => {},
  offerEnter: () => false,
  onDelete: () => {},
  onExpand: () => {},
};

function renderBlock(composing: boolean) {
  const { container } = render(
    <PluginProvider plugins={[]}>
      <PastedTextBlock
        body={"one\ntwo\nthree\nfour"}
        editing={composing ? editing : undefined}
      />
    </PluginProvider>,
  );
  const header = container.querySelector("button[aria-expanded]")!;
  return {
    text: container.querySelector<HTMLElement>(composing ? "textarea" : "pre")!,
    expanded: () => header.getAttribute("aria-expanded"),
  };
}

// The browser sends a click after a drag: one that selected text must leave
// the folded block as it is.
test("sent: a drag over the folded text selects, a plain click unfolds", () => {
  const { text, expanded } = renderBlock(false);
  window.getSelection()!.selectAllChildren(text);
  fireEvent.click(text);
  expect(expanded()).toBe("false");
  window.getSelection()!.removeAllRanges();
  fireEvent.click(text);
  expect(expanded()).toBe("true");
});

test("composing: a drag over the folded text selects, a plain click unfolds", () => {
  const { text, expanded } = renderBlock(true);
  const field = text as HTMLTextAreaElement;
  field.focus();
  field.setSelectionRange(0, 5);
  fireEvent.click(field);
  expect(expanded()).toBe("false");
  field.setSelectionRange(2, 2);
  fireEvent.click(field);
  expect(expanded()).toBe("true");
});
