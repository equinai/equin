import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { useRef } from "react";
import { WithShortcuts } from "../testing";
import { useSurfacePaste } from "../internal/surface-paste";

afterEach(cleanup);

/** A listing taking pastes in its own region, with a row and a name field. */
function Listing({
  name,
  onPaste,
  takes = true,
}: {
  name: string;
  onPaste: (name: string) => void;
  takes?: boolean;
}) {
  const root = useRef<HTMLDivElement | null>(null);
  useSurfacePaste({
    region: { root, pointer: true },
    when: () => takes,
    handler: () => onPaste(name),
  });
  return (
    <div ref={root} data-testid={name}>
      <div tabIndex={0} data-testid={`${name}-row`} />
      <input data-testid={`${name}-field`} />
    </div>
  );
}

describe("surface paste", () => {
  it("a paste on the body (the focused row unmounted) reaches the one listing", () => {
    const pasted = vi.fn();
    render(
      <WithShortcuts>
        <Listing name="a" onPaste={pasted} />
      </WithShortcuts>,
    );
    const notCancelled = fireEvent.paste(document.body);
    expect(pasted.mock.calls).toEqual([["a"]]);
    expect(notCancelled).toBe(false);
  });

  it("a text field keeps its own paste", () => {
    const pasted = vi.fn();
    const { getByTestId } = render(
      <WithShortcuts>
        <Listing name="a" onPaste={pasted} />
      </WithShortcuts>,
    );
    expect(fireEvent.paste(getByTestId("a-field"))).toBe(true);
    expect(pasted).not.toHaveBeenCalled();
  });

  it("focus placed elsewhere on the surface: the listing takes no paste", () => {
    const pasted = vi.fn();
    const { getByTestId } = render(
      <WithShortcuts>
        <button data-testid="elsewhere" />
        <Listing name="a" onPaste={pasted} />
      </WithShortcuts>,
    );
    fireEvent.paste(getByTestId("elsewhere"));
    expect(pasted).not.toHaveBeenCalled();
    // …unless the pointer is over it.
    fireEvent.pointerOver(getByTestId("a-row"));
    fireEvent.paste(getByTestId("elsewhere"));
    expect(pasted.mock.calls).toEqual([["a"]]);
  });

  it("two listings: the one holding focus takes it, the body none", () => {
    const pasted = vi.fn();
    const { getByTestId } = render(
      <WithShortcuts>
        <Listing name="a" onPaste={pasted} />
        <Listing name="b" onPaste={pasted} />
      </WithShortcuts>,
    );
    fireEvent.paste(getByTestId("b-row"));
    expect(pasted.mock.calls).toEqual([["b"]]);
    fireEvent.paste(document.body);
    expect(pasted.mock.calls).toEqual([["b"]]);
  });

  it("a listing with nothing to paste leaves the paste to the browser", () => {
    const pasted = vi.fn();
    render(
      <WithShortcuts>
        <Listing name="a" onPaste={pasted} takes={false} />
      </WithShortcuts>,
    );
    expect(fireEvent.paste(document.body)).toBe(true);
    expect(pasted).not.toHaveBeenCalled();
  });
});
