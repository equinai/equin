import type { Memory } from "../../core";
import type { _flashcardsMemory } from "./tables";

type Row = typeof _flashcardsMemory.$inferSelect;

/** A `flashcards_memory` row as core's `Memory`. */
export function memoryFromRow(r: Row): Memory {
  return {
    fsrs: r.fsrs,
    lastAnswer: r.lastAnswer,
    lastAnsweredAt: r.lastAnsweredAt.getTime(),
  };
}

/** Core's `Memory` as the row's columns it sets. */
export function memoryToRow(
  m: Memory,
): Pick<Row, "fsrs" | "lastAnswer" | "lastAnsweredAt"> {
  return {
    fsrs: m.fsrs,
    lastAnswer: m.lastAnswer,
    lastAnsweredAt: new Date(m.lastAnsweredAt),
  };
}
