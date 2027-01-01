import type { Sheet } from "../../core";

// What the page and its engraving worker say to each other
// (`sheet-engraver.ts` ⇄ `engrave.worker.ts`). Plain data, structured-cloned.

/** Where the worker fetches the fonts from: same-origin absolute URLs. */
export interface FontUrls {
  music: string;
  text: readonly string[];
}

/** Page → worker. */
export type ToWorker =
  /** First, and once. */
  | { type: "start"; name: string; fonts: FontUrls }
  /** The score the next requests are for, in place of the one before. */
  | { type: "score"; score: number; xml: string; transpose: number }
  /** Break that score to a width, dropping any request not answered yet. */
  | {
      type: "engrave";
      request: number;
      score: number;
      width: number;
      hiddenStaves: readonly number[];
    };

/** Worker → page: a request's answer. A dropped request has none. */
export type FromWorker =
  | { request: number; ok: true; sheet: Sheet }
  | { request: number; ok: false; error: string };
