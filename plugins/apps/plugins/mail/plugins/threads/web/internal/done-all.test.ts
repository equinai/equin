import { describe, expect, it } from "bun:test";
import {
  drawnRowsOf,
  type DataViewRowEntry,
  type DrawnRows,
} from "@plugins/primitives/plugins/data-view/core";
import type { MailThreadRow } from "@plugins/apps/plugins/mail/plugins/cache/core";
import { roleMailboxId } from "@plugins/apps/plugins/mail/plugins/provider/core";
import { doneAllTarget } from "./done-all";

const inbox = roleMailboxId("inbox");

function thread(
  id: string,
  over: Partial<Pick<MailThreadRow, "mailboxes" | "locked">> = {},
): MailThreadRow {
  return {
    id,
    mailboxes: [inbox],
    locked: false,
    ...over,
  } as unknown as MailThreadRow;
}

const row = (t: MailThreadRow): DataViewRowEntry<unknown> => ({
  row: t,
  key: t.id,
});

const target = (threads: MailThreadRow[]) =>
  doneAllTarget(
    drawnRowsOf(threads.map(row)) as unknown as DrawnRows<MailThreadRow>,
  );

describe("a Done all marks only conversations drawn", () => {
  it("leaves locked threads and threads already out of the Inbox, counting the locked", () => {
    const t = target([
      thread("a"),
      thread("p", { locked: true }),
      thread("done", { mailboxes: [] }),
    ]);
    expect(t?.drawn.rows.map((r) => r.id)).toEqual(["a"]);
    expect(t?.lockedKept).toBe(1);
  });

  it("offers nothing when nothing drawn is in the Inbox and unlocked", () => {
    // A closed bundle, a collapsed day: no row is drawn.
    expect(target([])).toBeNull();
    expect(target([thread("p", { locked: true })])).toBeNull();
  });
});
