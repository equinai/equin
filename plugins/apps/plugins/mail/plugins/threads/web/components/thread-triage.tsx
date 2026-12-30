import type { ReactNode } from "react";
import type { ItemActionProps } from "@plugins/primitives/plugins/data-view/web";
import { useMultiSelect } from "@plugins/primitives/plugins/multi-select/web";
import type { MailThreadRow } from "@plugins/apps/plugins/mail/plugins/cache/core";
import { useListStepper } from "@plugins/primitives/plugins/data-view/plugins/list/web";
import { threadIdKind } from "@plugins/apps/plugins/mail/plugins/provider/core";
import { BulkThreadActions, ThreadActions } from "../internal/actions";
import { mailThreadsStepper, stepOffOpenThread } from "../internal/stepper";
import { mailThreadPane } from "../panes";

/**
 * A row's hover cluster: Lock, Label, ⋯ (Pin, Delete), the primary action. On the row of the
 * thread open in the reader, an action moving it away moves the reader on
 * too, as the reader's own Done does: to the next thread of the list (in an
 * open bundle, the bundle's next one), else it closes.
 */
export function RowTriage({ row }: ItemActionProps<MailThreadRow>): ReactNode {
  const open = mailThreadPane.useRouteEntry();
  const stepper = useListStepper(mailThreadsStepper);
  const isOpen =
    open !== null && threadIdKind.key(open.params.threadId) === row.id;
  return (
    // A click on an action is not a click on the row (which opens it).
    <span onClick={(e) => e.stopPropagation()}>
      <ThreadActions
        row={row}
        {...(isOpen
          ? {
              onLeave: () =>
                stepOffOpenThread(stepper, () =>
                  mailThreadPane.close(open.instanceId),
                ),
            }
          : {})}
      />
    </span>
  );
}

/**
 * The selection bar's actions, over the checked threads by id (the bar acts
 * on ids: the server answers each op's undo, so it needs no thread's facts).
 */
export function MailBulkActions({ inTrash }: { inTrash: boolean }): ReactNode {
  const { selectedIds, clearAll } = useMultiSelect();
  return (
    <BulkThreadActions
      ticked={selectedIds}
      inTrash={inTrash}
      clear={clearAll}
    />
  );
}
