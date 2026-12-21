import type { PartialBlock, PartialMessage } from "@plugins/conversations/core";
import { speakableSentences } from "@plugins/media/plugins/speech/core";

/**
 * What voice mode says of a conversation's streamed reply — the main agent's
 * message as it is written (`conversationPartialMessage`), one value after
 * the next. Pure: the caller feeds every value it sees and says what comes
 * back.
 *
 * - **Never the reply already there.** The message held when voice mode was
 *   turned on is never read, nor any message read before (a value that comes
 *   back is never read twice).
 * - **Each sentence once, as it streams.** Per text block, a count of the
 *   sentences said; `speakableSentences` is prefix-stable, so the ones past
 *   the count are new. A closed block says its tail. Thinking and tool calls
 *   are not said; text before a tool call is.
 * - **A lost tail is told.** The value turning null, or another message
 *   starting, while a text block of the one being read is still open means
 *   its rest never came (a backend restart, an interrupt, an error): those
 *   blocks come back as `lost`, never silently dropped.
 */
export interface ReaderState {
  /** The message being read, and how far into each of its text blocks. */
  readonly reading: ReadingMessage | null;
  /** Messages never to read (again): the one held at the start, those read. Newest last. */
  readonly passed: readonly string[];
}

export interface ReadingMessage {
  readonly messageId: string;
  readonly blocks: readonly ReadBlock[];
}

/** One text block of the message being read. */
export interface ReadBlock {
  /** Its content-block index in the message. */
  readonly index: number;
  /** Its markdown as last seen. */
  readonly text: string;
  /** How many of its sentences were handed out. */
  readonly said: number;
  readonly closed: boolean;
}

/** One sentence to say. */
export interface Utterance {
  readonly messageId: string;
  /** The text block it is from (content-block index). */
  readonly block: number;
  readonly text: string;
}

/** Text blocks whose end never came. */
export interface LostTail {
  readonly messageId: string;
  readonly blocks: readonly ReadBlock[];
}

export interface ReaderStep {
  readonly state: ReaderState;
  readonly say: readonly Utterance[];
  readonly lost: LostTail | null;
}

/** How many passed message ids are remembered (a value only ever comes back recently). */
const PASSED_KEPT = 32;

/** Voice mode turned on while `held` was the value: that message is never read. */
export function startReading(held: PartialMessage | null): ReaderState {
  return { reading: null, passed: held ? [held.messageId] : [] };
}

function pass(passed: readonly string[], id: string): readonly string[] {
  if (passed.includes(id)) return passed;
  return [...passed, id].slice(-PASSED_KEPT);
}

function openBlocks(reading: ReadingMessage): readonly ReadBlock[] {
  return reading.blocks.filter((b) => !b.closed);
}

/**
 * The next value: what is new to say, and whether a tail was lost.
 *
 * `newMessages: false` (the user left the conversation): the message being
 * read goes on to its end, but a message that starts after it is passed,
 * never said — the voice finishes the reply it was saying, and no other.
 */
export function readStep(
  state: ReaderState,
  value: PartialMessage | null,
  { newMessages = true }: { newMessages?: boolean } = {},
): ReaderStep {
  let { reading, passed } = state;
  let lost: LostTail | null = null;

  // The message being read is over when the value moves off it.
  if (reading && value?.messageId !== reading.messageId) {
    const open = openBlocks(reading);
    if (open.length > 0) lost = { messageId: reading.messageId, blocks: open };
    passed = pass(passed, reading.messageId);
    reading = null;
  }
  if (value === null || (reading === null && passed.includes(value.messageId)))
    return { state: { reading, passed }, say: [], lost };
  if (reading === null && !newMessages)
    return {
      state: { reading, passed: pass(passed, value.messageId) },
      say: [],
      lost,
    };

  const say: Utterance[] = [];
  const before = reading?.blocks ?? [];
  const blocks: ReadBlock[] = [];
  for (const block of value.blocks) {
    if (block.kind !== "text") continue;
    const prev = before.find((b) => b.index === block.index);
    blocks.push(readBlock(value.messageId, block, prev, say));
  }
  // A block seen before and missing now stays as it was (never re-said).
  for (const prev of before) {
    if (!blocks.some((b) => b.index === prev.index)) blocks.push(prev);
  }
  blocks.sort((a, b) => a.index - b.index);
  return {
    state: { reading: { messageId: value.messageId, blocks }, passed },
    say,
    lost,
  };
}

function readBlock(
  messageId: string,
  block: Extract<PartialBlock, { kind: "text" }>,
  prev: ReadBlock | undefined,
  say: Utterance[],
): ReadBlock {
  const closed = block.closed === true;
  const sentences = speakableSentences(block.text, { closed });
  const from = prev?.said ?? 0;
  for (const text of sentences.slice(from)) {
    say.push({ messageId, block: block.index, text });
  }
  return {
    index: block.index,
    text: block.text,
    said: Math.max(from, sentences.length),
    closed: closed || (prev?.closed ?? false),
  };
}

/**
 * The user cut in: the message being read is never said further — its rest,
 * still streaming or not, is passed (no lost tail: it was the user's choice).
 */
export function passReading(state: ReaderState): ReaderState {
  if (!state.reading) return state;
  return {
    reading: null,
    passed: pass(state.passed, state.reading.messageId),
  };
}
