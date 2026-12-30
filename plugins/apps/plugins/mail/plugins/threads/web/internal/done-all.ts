import {
  narrowDrawnRows,
  type DrawnRows,
} from "@plugins/primitives/plugins/data-view/core";
import {
  primaryMailAction,
  type MailThreadRow,
} from "@plugins/apps/plugins/mail/plugins/cache/core";

/** What a Done all marks, and the locked threads it leaves (its toast says how many). */
export interface DoneAllTarget {
  drawn: DrawnRows<MailThreadRow>;
  lockedKept: number;
}

/**
 * What a Done all marks — a day's, or an open bundle's: of the conversations
 * it draws (`DrawnRows`: none while folded, never one behind "Show more"; a
 * day's never a bundle's), those whose action is Done, locked ones left out
 * (`lockedKept`): a lock turns Done off. `null` when it has nothing to mark
 * (no Done all is offered).
 */
export function doneAllTarget(
  drawn: DrawnRows<MailThreadRow>,
): DoneAllTarget | null {
  const inbox = narrowDrawnRows(
    drawn,
    (t) => primaryMailAction(t.mailboxes).op === "archive",
  );
  const unlocked = narrowDrawnRows(inbox, (t) => t.locked !== true);
  if (unlocked.rows.length === 0) return null;
  return {
    drawn: unlocked,
    lockedKept: inbox.rows.length - unlocked.rows.length,
  };
}
