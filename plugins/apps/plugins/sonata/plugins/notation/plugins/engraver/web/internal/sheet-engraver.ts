import type { PrintedScore } from "@plugins/apps/plugins/sonata/plugins/score/core";
import type { Sheet } from "../../core";
import type { FromWorker, ToWorker } from "./protocol";
import { engravingFontUrls } from "./sheet-fonts";

/** How a score is to be engraved. */
export interface SheetRequest {
  /** The line width, in sheet units. */
  readonly width: number;
  /**
   * The staves to leave out (`SheetNote.staff` numbers), not all of them. The
   * others keep their numbers, and `SheetContent` still lists every note.
   */
  readonly hiddenStaves: readonly number[];
}

export type EngraveAnswer =
  { ok: true; sheet: Sheet } | { ok: false; error: Error };

interface Pending {
  request: number;
  onAnswer: (answer: EngraveAnswer) => void;
}

let instances = 0;

/**
 * One engraving worker, started by the first request. It answers the newest
 * request only: asking again drops the one before, whose `onAnswer` is never
 * called.
 */
export class SheetEngraver {
  private worker: Worker | null = null;
  private sent: PrintedScore | null = null;
  private scores = 0;
  private requests = 0;
  private pending: Pending | null = null;

  private post(m: ToWorker): void {
    this.started().postMessage(m);
  }

  private started(): Worker {
    if (this.worker !== null) return this.worker;
    const worker = new Worker(new URL("./engrave.worker.ts", import.meta.url), {
      type: "module",
      name: "sonata engraver",
    });
    worker.onmessage = (e: MessageEvent<FromWorker>) => {
      const m = e.data;
      if (m.request !== this.pending?.request) return;
      this.settle(
        m.ok
          ? { ok: true, sheet: m.sheet }
          : { ok: false, error: new Error(m.error) },
      );
    };
    worker.onerror = (e) => {
      // Shown by whoever asked; a later request starts a new worker.
      e.preventDefault();
      this.stop();
      this.settle({
        ok: false,
        error: new Error(`[engraver] the worker failed: ${e.message}`),
      });
    };
    this.worker = worker;
    worker.postMessage({
      type: "start",
      name: `sheet${++instances}`,
      fonts: engravingFontUrls(),
    } satisfies ToWorker);
    return worker;
  }

  private settle(answer: EngraveAnswer): void {
    const pending = this.pending;
    this.pending = null;
    pending?.onAnswer(answer);
  }

  private stop(): void {
    this.worker?.terminate();
    this.worker = null;
    this.sent = null;
  }

  /** Engrave `printed` as `wanted` says. */
  engrave(
    printed: PrintedScore,
    wanted: SheetRequest,
    onAnswer: (answer: EngraveAnswer) => void,
  ): void {
    if (this.sent !== printed) {
      this.post({
        type: "score",
        score: ++this.scores,
        xml: printed.xml,
        transpose: printed.transpose,
      });
      this.sent = printed;
    }
    const request = ++this.requests;
    this.pending = { request, onAnswer };
    this.post({
      type: "engrave",
      request,
      score: this.scores,
      width: wanted.width,
      hiddenStaves: wanted.hiddenStaves,
    });
  }

  /** Stop the worker and drop what it was doing. A later request restarts it. */
  dispose(): void {
    this.pending = null;
    this.stop();
  }
}
