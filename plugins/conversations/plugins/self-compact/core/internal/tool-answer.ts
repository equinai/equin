/**
 * The text of `compact_context`'s answer, written by the tool (server) and read
 * back by its transcript card, from this one place so the two cannot drift. A
 * text the reader does not recognise stays text.
 */
export type CompactContextAnswer =
  /** Recorded: `/compact` is sent once the agent's turn ends. */
  { kind: "queued" };

export type ReadCompactContextAnswer =
  CompactContextAnswer | { kind: "text"; text: string };

const QUEUED =
  "Compaction queued: it runs once this turn ends. End your turn now.";

export function formatCompactContextAnswer(
  answer: CompactContextAnswer,
): string {
  switch (answer.kind) {
    case "queued":
      return QUEUED;
  }
}

export function readCompactContextAnswer(
  text: string,
): ReadCompactContextAnswer {
  if (text.trim() === QUEUED) return { kind: "queued" };
  return { kind: "text", text };
}
