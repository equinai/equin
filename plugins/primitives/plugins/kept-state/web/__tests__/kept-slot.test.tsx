import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineKept } from "../define-kept";
import { forgetKeepScope, KeepScope } from "../keep-scope";
import { useKeptSlot, type KeptSlot } from "../use-kept-slot";

const offset = defineKept({
  owner: "kept-slot-test.offset",
  tier: "view",
  schema: z.object({ top: z.number() }),
});

type Slot = KeptSlot<{ top: number }> | null;

function Holder({
  name,
  got,
}: {
  name: string | null;
  got: (s: Slot) => void;
}) {
  got(useKeptSlot(offset, name));
  return null;
}

function mount(pane: string, name: string | null = "body") {
  let slot: Slot = null;
  const view = render(
    <KeepScope segment="t:slot">
      <KeepScope segment={pane}>
        <Holder name={name} got={(s) => (slot = s)} />
      </KeepScope>
    </KeepScope>,
  );
  return { slot: () => slot, view };
}

describe("useKeptSlot", () => {
  it("reads back what it wrote, in the same place and after a remount", () => {
    const first = mount("p:one");
    expect(first.slot()!.read()).toBeNull();
    first.slot()!.write({ top: 120 });
    expect(first.slot()!.read()).toEqual({ top: 120 });
    first.view.unmount();
    expect(mount("p:one").slot()!.read()).toEqual({ top: 120 });
    // Another place, another key: their own entries.
    expect(mount("p:two").slot()!.read()).toBeNull();
    expect(mount("p:one", "other").slot()!.read()).toBeNull();
  });

  it("is null outside every KeepScope and for a null key", () => {
    let slot: Slot = offsetNever;
    render(<Holder name="body" got={(s) => (slot = s)} />);
    expect(slot).toBeNull();
    expect(mount("p:three", null).slot()).toBeNull();
  });

  it("its entry goes with its place, and a write after the close stores nothing", () => {
    const a = mount("p:closed");
    a.slot()!.write({ top: 300 });
    forgetKeepScope("p:closed");
    expect(a.slot()!.read()).toBeNull();
    // The close's own unmount saving where the scroller was.
    a.slot()!.write({ top: 300 });
    expect(a.slot()!.read()).toBeNull();
    a.view.unmount();
    // The place opened again (Back to the closed pane): empty, and kept anew.
    const b = mount("p:closed");
    expect(b.slot()!.read()).toBeNull();
    b.slot()!.write({ top: 40 });
    expect(b.slot()!.read()).toEqual({ top: 40 });
  });

  it("a closed tab takes the entries of the panes in it", () => {
    const a = mount("p:in-tab");
    a.slot()!.write({ top: 7 });
    forgetKeepScope("t:slot");
    expect(a.slot()!.read()).toBeNull();
  });
});

const offsetNever: Slot = {
  read: () => null,
  write: () => {},
  clear: () => {},
};
