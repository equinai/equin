import { IconButton } from "@plugins/primitives/plugins/icon-button/web";
import { ResourceErrorInline } from "@plugins/network/plugins/live/plugins/live-state/web";
import { useStar } from "../internal/use-star";
import { symbol } from "@plugins/ui/plugins/icons/core";

const starIcon = symbol("star");

/**
 * The star toggle, shared by the sidebar row action and the page's "⋯" menu
 * (where, as an `IconButton`, it draws itself as a menu item or a panel row). The star is drawn active (filled) when favorited, at rest when not.
 */
export function StarButton({ pageId }: { pageId: string }) {
  const star = useStar(pageId);
  if (star.status === "loading") {
    // Not known yet: the button's own loading state (a spinner, disabled) —
    // never the hollow star, which is what "not a favorite" looks like.
    return (
      <IconButton icon={starIcon} label="Loading favorites" loading disabled />
    );
  }
  if (star.status === "error") {
    return (
      <ResourceErrorInline
        variant="icon"
        icon={starIcon}
        subject="favorites"
        error={star.error}
        refetch={star.refetch}
      />
    );
  }
  const { isStarred, toggle } = star.data;
  return (
    <IconButton
      icon={starIcon}
      label={isStarred ? "Remove from favorites" : "Add to favorites"}
      pressed={isStarred}
      pressedLook="marked"
      onClick={toggle}
    />
  );
}
