import {
  enqueueOnSendLane,
  pushRowPatch,
  resourceSendLaneKey,
  type RowPatchHandle,
  type SendLaneKey,
} from "@plugins/network/plugins/live/web";
import type { LiveRowsCollection } from "@plugins/network/plugins/live/core";

/** What a write does to some rows of ONE collection, as every read of it draws it. */
export interface RowPrediction<Row> {
  /** The rows it changes, by key. */
  ids: readonly string[];
  /**
   * The filterable columns it changes. A window's filter is re-decided over
   * the predicted row on these only, so a row the write moves out of a
   * window leaves it at once; `[]` for a write that moves no row.
   */
  columns: readonly (keyof Row & string)[];
  /**
   * The row as the write leaves it — pure, the same reducer the server
   * applies where one exists — or `null`: the write takes the row out of
   * this collection's set (a membership the server decides by its own
   * `where`, which no read's filter states).
   */
  apply: (row: Row) => Row | null;
}

/** A write to some rows of a collection, predicted on every read of it (see {@link writeRows}). */
export interface RowWrite<Row, T> extends RowPrediction<Row> {
  /** The write itself. Resolved: the server holds it (and has notified its readers). */
  send: () => Promise<T>;
}

/** One collection and what a write does to its rows (an entry of {@link writeRowsAcross}). */
export type CollectionRowPrediction = {
  // A collection with its own row type each: the pair is checked where it is
  // built (`rowPrediction`), so the list holds them erased.
  readonly collection: LiveRowsCollection<unknown>;
  readonly prediction: RowPrediction<unknown>;
};

/** Pair a collection with what a write does to its rows, typed by that collection's rows. */
export function rowPrediction<Row>(
  collection: LiveRowsCollection<Row>,
  prediction: RowPrediction<Row>,
): CollectionRowPrediction {
  return {
    collection: collection as LiveRowsCollection<unknown>,
    prediction: prediction as RowPrediction<unknown>,
  };
}

/**
 * Write rows of a collection read through windows, optimistically: the
 * prediction is drawn by every read of the collection at once — the row
 * changed in place, or gone from each window whose filter it no longer
 * matches (`network/live`'s row overlay) — from this call on, never by
 * writing into the cache. The send joins the collection's send lane, so two
 * writes leave in the order they were made (an undo after its write).
 *
 * Resolved (to the send's answer), the prediction gives way to the
 * server's rows as they arrive.
 * Rejected, it is dropped (the server does not hold the write) and the
 * rejection is returned to the caller, who says so — a write is never
 * reverted silently.
 */
export function writeRows<Row, T>(
  collection: LiveRowsCollection<Row>,
  write: RowWrite<Row, T>,
): Promise<T> {
  return writeRowsAcross([rowPrediction(collection, write)], {
    lane: resourceSendLaneKey(collection.key, undefined),
    send: write.send,
  });
}

/**
 * {@link writeRows} for ONE write whose rows are read through several
 * collections (a conversation closed: changed in the by-id read, gone from
 * the live set): each collection's prediction is pushed at once, acked or
 * dropped together with the one send.
 *
 * The send rides `lane` — the entity the write is about, so two writes to it
 * leave in order (a restore after its close) while writes to other entities
 * do not wait behind a slow one.
 */
export async function writeRowsAcross<T>(
  predictions: readonly CollectionRowPrediction[],
  write: { lane: SendLaneKey; send: () => Promise<T> },
): Promise<T> {
  const handles: RowPatchHandle[] = predictions.map(
    ({ collection, prediction }) =>
      pushRowPatch(collection.key, {
        ids: new Set(prediction.ids),
        columns: new Set(prediction.columns),
        apply: (row) => prediction.apply(row) as Record<string, unknown> | null,
      }),
  );
  let answer: T;
  try {
    answer = await enqueueOnSendLane(write.lane, write.send);
  } catch (err) {
    for (const h of handles) h.drop();
    throw err;
  }
  for (const h of handles) h.ack();
  return answer;
}
