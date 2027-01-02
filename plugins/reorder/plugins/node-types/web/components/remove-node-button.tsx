import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { hoverRevealTarget } from "@plugins/primitives/plugins/hover-reveal/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";

const closeIcon = symbol("close");

/**
 * The hover-revealed × badge overhanging a leaf node's edit-mode placeholder
 * (the placeholder is its `hoverRevealGroup`). Shared by the leaf node types so a spacer
 * and a divider are removed the same way.
 */
export function RemoveNodeButton({
  label,
  onRemove,
}: {
  label: string;
  onRemove: () => void;
}) {
  return (
    <button
      // eslint-disable-next-line layout/no-adhoc-layout -- hover-revealed × badge overhanging the placeholder corner (off-ramp pixel overhang)
      className={cn(
        "absolute -top-1.5 -right-1.5 z-raised flex h-4 w-4 items-center justify-center rounded-full bg-destructive text-destructive-foreground text-3xs",
        hoverRevealTarget,
        // At 80% until the pointer is on the badge itself.
        "group-hover/hover-reveal:opacity-80 hover:opacity-100!",
      )}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onRemove();
      }}
      aria-label={label}
    >
      <Icon icon={closeIcon} className="size-2.5" />
    </button>
  );
}
