import { useImperativeHandle, useRef, type ReactNode, type Ref } from "react";
import { ControlSizeProvider } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import type { RowFocus } from "@plugins/primitives/plugins/css/plugins/row/web";
import { focusElement } from "@plugins/primitives/plugins/dom/plugins/scroll-reveal/web";
import { IconButton } from "@plugins/primitives/plugins/icon-button/web";
import type { RowFoldTriggerProps } from "@plugins/primitives/plugins/virtual-rows/plugins/row-fold/web";
import type { IconRef } from "@plugins/ui/plugins/icons/core";
import { dataPart } from "@plugins/primitives/plugins/data-view/core";

/**
 * A group headed by its icon alone, in the margin of its first row
 * (`TableViewOptions.groupHeader: "margin"`): the group's name in the tooltip,
 * the fold on the click.
 */
export function MarginGroupHeader({
  icon,
  label,
  trigger,
  onToggle,
  focusRef,
}: {
  icon: IconRef;
  label: string;
  /** The fold this header triggers (`DataTableGroup.header`'s). */
  trigger: RowFoldTriggerProps;
  onToggle: () => void;
  focusRef: Ref<RowFocus>;
}): ReactNode {
  const button = useRef<HTMLButtonElement>(null);
  useImperativeHandle(
    focusRef,
    () => ({ focus: ({ reveal }) => focusElement(button.current, { reveal }) }),
    [],
  );
  return (
    // The icon is a 16px mark, whatever density the table's controls take.
    <ControlSizeProvider size="sm">
      <IconButton
        ref={button}
        icon={icon}
        label={label}
        // A mark, not a button at rest: an open fold is this header's usual
        // state, so it does not wear the button's expanded fill.
        className="text-muted-foreground aria-expanded:bg-transparent aria-expanded:text-muted-foreground hover:bg-transparent hover:text-foreground aria-expanded:hover:text-foreground"
        {...dataPart("dv.group-header")}
        {...trigger}
        onClick={onToggle}
      />
    </ControlSizeProvider>
  );
}
