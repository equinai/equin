import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { PluginProvider } from "@plugins/framework/plugins/web-sdk/core";
import { transient } from "@plugins/primitives/plugins/kept-state/core";
import { TextEditor } from "@plugins/primitives/plugins/text-editor/web";
import { loadLazyComponents } from "@plugins/primitives/plugins/lazy-component/web/testing";
import "../internal/register";
import { wrapPastedText } from "../../core/pasted-text";

beforeAll(loadLazyComponents);
afterEach(cleanup);

// Enter in a pasted block's text does what it does in the editor's own text:
// the editor's submit rule decides, the textarea keeps only a newline.
async function renderBlock(submitMode: "enter" | "cmd-enter") {
  const onSubmit = vi.fn();
  const { container } = render(
    <PluginProvider plugins={[]}>
      <TextEditor
        keep={transient("test")}
        value={wrapPastedText("a\nb")}
        onChange={() => {}}
        onSubmit={onSubmit}
        submitMode={submitMode}
      />
    </PluginProvider>,
  );
  // Folded, as a block lands: its preview is the editor itself.
  const textarea = await waitFor(() => {
    const el = container.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Pasted text"]',
    );
    expect(el).not.toBeNull();
    return el!;
  });
  return { onSubmit, textarea };
}

describe("Enter inside a pasted block", () => {
  test("a bare Enter sends where Enter sends", async () => {
    const { onSubmit, textarea } = await renderBlock("enter");
    const sent = !fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(sent).toBe(true); // default prevented: no newline
  });

  test("Shift+Enter is a newline", async () => {
    const { onSubmit, textarea } = await renderBlock("enter");
    const kept = fireEvent.keyDown(textarea, { key: "Enter", shiftKey: true });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(kept).toBe(true);
  });

  test("a ⌘↵ composer: Enter is a newline, ⌘Enter sends", async () => {
    const { onSubmit, textarea } = await renderBlock("cmd-enter");
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.keyDown(textarea, { key: "Enter", metaKey: true });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  test("folded, the text is the editor, and a toggle keeps the same one", async () => {
    const { textarea } = await renderBlock("enter");
    const header = textarea
      .closest("[contenteditable=false]")!
      .querySelector<HTMLButtonElement>("button[aria-expanded]")!;
    expect(header.getAttribute("aria-expanded")).toBe("false");
    expect(textarea.closest("[inert]")).toBeNull();
    fireEvent.click(header);
    expect(header.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(header);
    expect(
      header
        .parentElement!.closest("[contenteditable=false]")!
        .querySelector('textarea[aria-label="Pasted text"]'),
    ).toBe(textarea);
  });
});
