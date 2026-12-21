import { describe, expect, test } from "bun:test";
import type { PartialBlock, PartialMessage } from "@plugins/conversations/core";
import { readStep, startReading, type ReaderState } from "./reader";

const text = (index: number, t: string, closed?: true): PartialBlock => ({
  kind: "text",
  index,
  text: t,
  ...(closed ? { closed } : {}),
});
const tool = (index: number, closed?: true): PartialBlock => ({
  kind: "tool_use",
  index,
  toolUseId: `toolu_${index}`,
  name: "Read",
  inputJson: '{"file_path":"a.ts"',
  ...(closed ? { closed } : {}),
});
const msg = (messageId: string, ...blocks: PartialBlock[]): PartialMessage => ({
  messageId,
  blocks,
});

/** Feeds the values in order; every sentence said, and every lost tail. */
function run(
  held: PartialMessage | null,
  values: readonly (PartialMessage | null)[],
): { said: string[]; lost: string[]; state: ReaderState } {
  let state = startReading(held);
  const said: string[] = [];
  const lost: string[] = [];
  for (const value of values) {
    const step = readStep(state, value);
    state = step.state;
    said.push(...step.say.map((u) => u.text));
    if (step.lost) {
      lost.push(
        `${step.lost.messageId}:${step.lost.blocks.map((b) => b.index).join(",")}`,
      );
    }
  }
  return { said, lost, state };
}

describe("voice mode reader", () => {
  test("the message held when turned on is never read, open or finished", () => {
    const held = msg("m1", text(0, "Already on screen. Still writing"));
    const { said, lost } = run(held, [
      msg("m1", text(0, "Already on screen. Still writing more. ")),
      msg("m1", text(0, "Already on screen. Still writing more. Done.", true)),
      // A finished reply stays in the value after its turn.
      msg("m1", text(0, "Already on screen. Still writing more. Done.", true)),
    ]);
    expect(said).toEqual([]);
    expect(lost).toEqual([]);
  });

  test("each sentence once, as the text streams", () => {
    const { said } = run(null, [
      msg("m2", text(0, "I checked")),
      msg("m2", text(0, "I checked the build. It pass")),
      msg("m2", text(0, "I checked the build. It passed. Then")),
      // The same value again (a re-render, a reconnect replay): nothing new.
      msg("m2", text(0, "I checked the build. It passed. Then")),
      msg(
        "m2",
        text(0, "I checked the build. It passed. Then I pushed it.", true),
      ),
      msg(
        "m2",
        text(0, "I checked the build. It passed. Then I pushed it.", true),
      ),
    ]);
    expect(said).toEqual([
      "I checked the build.",
      "It passed.",
      "Then I pushed it.",
    ]);
  });

  test("text before a tool call is said; the call and thinking are not", () => {
    const { said } = run(null, [
      msg("m3", { kind: "thinking", index: 0, text: "Let me think. Hmm." }),
      msg(
        "m3",
        {
          kind: "thinking",
          index: 0,
          text: "Let me think. Hmm.",
          closed: true,
        },
        text(1, "Let me look at that file.", true),
        tool(2),
      ),
      msg(
        "m3",
        {
          kind: "thinking",
          index: 0,
          text: "Let me think. Hmm.",
          closed: true,
        },
        text(1, "Let me look at that file.", true),
        tool(2, true),
      ),
      // The next model message after the tool result.
      msg("m4", text(0, "Found it. The test imports a missing file.", true)),
    ]);
    expect(said).toEqual([
      "Let me look at that file.",
      "Found it.",
      "The test imports a missing file.",
    ]);
  });

  test("code and tables are not said; the prose around them is", () => {
    const reply =
      "Here is the fix:\n\n```ts\nconst x = 1;\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nThat should do it.";
    const { said } = run(null, [msg("m5", text(0, reply, true))]);
    expect(said).toEqual(["Here is the fix:", "That should do it."]);
  });

  test("a value turning null while a block is open is a lost tail", () => {
    const { said, lost } = run(null, [
      msg("m6", text(0, "First sentence here. Second one is cut")),
      null, // the backend restarted, or the turn was interrupted
    ]);
    expect(said).toEqual(["First sentence here."]);
    expect(lost).toEqual(["m6:0"]);
  });

  test("another message starting while a block is open is a lost tail", () => {
    const { lost } = run(null, [
      msg("m7", text(0, "Cut off mid")),
      msg("m8", text(0, "A new reply.", true)),
    ]);
    expect(lost).toEqual(["m7:0"]);
  });

  test("a finished message leaving the value loses nothing", () => {
    const { lost } = run(null, [
      msg("m9", text(0, "All done.", true)),
      null, // cleared on the next turn's interrupt
      msg("m10", text(0, "Next.", true)),
    ]);
    expect(lost).toEqual([]);
  });

  test("a message read before is never read again when it comes back", () => {
    const { said } = run(null, [
      msg("m11", text(0, "Only once.", true)),
      msg("m12", text(0, "Another.", true)),
      msg("m11", text(0, "Only once.", true)),
    ]);
    expect(said).toEqual(["Only once.", "Another."]);
  });

  test("a lost message coming back is not read again", () => {
    const { said, lost } = run(null, [
      msg("m13", text(0, "Heard. Not heard")),
      null,
      msg("m13", text(0, "Heard. Not heard at all.", true)),
    ]);
    expect(said).toEqual(["Heard."]);
    expect(lost).toEqual(["m13:0"]);
  });

  test("the first sentence is cut after its first clause, so the voice starts early", () => {
    const { said } = run(null, [
      msg("m14", text(0, "Sure, I will look at the build now, and then")),
    ]);
    expect(said).toEqual(["Sure, I will look at the build now,"]);
  });

  test("away (no new messages): the reply being read is finished, a later one is passed", () => {
    let state = startReading(null);
    const said: string[] = [];
    const feed = (value: PartialMessage | null, newMessages = true): void => {
      const step = readStep(state, value, { newMessages });
      state = step.state;
      said.push(...step.say.map((u) => u.text));
    };
    feed(msg("m20", text(0, "I looked at the build. It fa")));
    // The user leaves: the rest of m20 is still said, as it is written.
    feed(
      msg("m20", text(0, "I looked at the build. It failed. The fix")),
      false,
    );
    feed(
      msg(
        "m20",
        text(0, "I looked at the build. It failed. The fix is one line.", true),
        tool(1),
      ),
      false,
    );
    // The next message of the same turn: never said, even after coming back.
    feed(msg("m21", text(0, "Pushed it. All green.")), false);
    feed(msg("m21", text(0, "Pushed it. All green. Done.", true)));
    expect(said).toEqual([
      "I looked at the build.",
      "It failed.",
      "The fix is one line.",
    ]);
    // Back: a message after it is read again.
    feed(msg("m22", text(0, "Next reply.", true)));
    expect(said.at(-1)).toBe("Next reply.");
  });

  test("away with nothing being read: a message starting is passed", () => {
    let state = startReading(null);
    let step = readStep(state, msg("m30", text(0, "Not for me.")), {
      newMessages: false,
    });
    expect(step.say).toEqual([]);
    state = step.state;
    step = readStep(state, msg("m30", text(0, "Not for me. Still not.", true)));
    expect(step.say).toEqual([]);
  });
});
