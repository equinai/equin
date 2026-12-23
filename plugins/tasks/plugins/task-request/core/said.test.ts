import { describe, expect, test } from "bun:test";
import {
  turnIdKind,
  type CitableTurn,
} from "@plugins/conversations/plugins/turn-ledger/core";
import { findSaid, type PersonWordsRow, type SaidSources } from "./said";

const turn = (
  kind: CitableTurn["kind"],
  text: string,
  state: CitableTurn["state"] = "accepted",
): CitableTurn => ({
  id: turnIdKind.mint(),
  kind,
  state,
  text,
});
const typed = (over: Partial<PersonWordsRow>): PersonWordsRow => ({
  id: "ptw-1",
  source: "launch",
  words: "fix the scroll bug",
  forText: null,
  ...over,
});
const from = (over: Partial<SaidSources>): SaidSources => ({
  turns: [],
  personWords: [],
  description: null,
  ...over,
});
const SAID = "fix the scroll bug";

describe("findSaid", () => {
  test("a message the user typed wins over the launch prompt", () => {
    const message = turn("turn", "Please FIX the\n scroll bug");
    const out = findSaid(
      SAID,
      from({
        turns: [message, turn("launch", SAID)],
        personWords: [typed({})],
      }),
    );
    expect(out).toEqual({
      kind: "found",
      evidence: { kind: "turn", turnId: message.id },
    });
  });

  test("a picked element's text in a message is not the user's words", () => {
    const text = `why this? <ui-context url="http://x/y" plugin="a"><picked-content>${SAID}</picked-content></ui-context> it looks odd`;
    const sources = from({ turns: [turn("turn", text)] });
    expect(findSaid(SAID, sources).kind).toBe("missing");
    expect(findSaid("it looks odd", sources).kind).toBe("found");
  });

  test("the page context and voice note the app adds to a message are not the user's words", () => {
    const text = `what is this\n\n<page-context app="pages" path="/a > b">\n${SAID}\n</page-context>\n<voice-mode language="en">answer in short sentences</voice-mode>`;
    const sources = from({ turns: [turn("turn", text)] });
    expect(findSaid(SAID, sources).kind).toBe("missing");
    expect(findSaid("answer in short sentences", sources).kind).toBe("missing");
    expect(findSaid("what is this", sources).kind).toBe("found");
  });

  test("an agent's reply quoted into a message is not the user's words", () => {
    const text = `Rebase\n\n > ${SAID}\n>\n> and the theme\n\nWe should have this too, 3 > 2`;
    const sources = from({ turns: [turn("turn", text)] });
    expect(findSaid(SAID, sources).kind).toBe("missing");
    expect(findSaid("and the theme", sources).kind).toBe("missing");
    expect(findSaid("have this too, 3 > 2", sources).kind).toBe("found");
  });

  test("a launch prompt counts only with the words a person typed", () => {
    const launch = turn("launch", `Investigate the crash. ${SAID}`);
    expect(findSaid(SAID, from({ turns: [launch] }))).toEqual({
      kind: "missing",
      inLaunchPrompt: true,
    });
    const sources = from({ turns: [launch], personWords: [typed({})] });
    expect(findSaid(SAID, sources)).toEqual({
      kind: "found",
      evidence: { kind: "launch", turnId: launch.id, personWordsId: "ptw-1" },
    });
    expect(findSaid("investigate the crash", sources).kind).toBe("missing");
    // Typed for the task, but never sent to this agent.
    expect(findSaid(SAID, from({ personWords: [typed({})] }))).toEqual({
      kind: "missing",
      inLaunchPrompt: false,
    });
  });

  test("a message repeating a launch prompt the user took back needs a person to have typed it", () => {
    const message = turn("turn", `Investigate the crash. ${SAID}, on Safari`);
    const turns = [
      message,
      turn("launch", `Investigate the crash. ${SAID}`, "returned"),
    ];
    const template = from({ turns });
    expect(findSaid("investigate the crash", template)).toEqual({
      kind: "missing",
      inLaunchPrompt: true,
    });
    // What they added is theirs, and so is a prompt they typed themselves.
    expect(findSaid("on Safari", template).kind).toBe("found");
    expect(findSaid(SAID, from({ turns, personWords: [typed({})] }))).toEqual({
      kind: "found",
      evidence: { kind: "turn", turnId: message.id },
    });
  });

  test("of several prompts back in the composer, one with a typed record is enough", () => {
    const turns = [
      turn("turn", SAID),
      turn("launch", `Rewritten: ${SAID}`, "returned"),
      turn("launch", `Task: ${SAID} today`, "returned"),
    ];
    const row = typed({ source: "description", forText: `${SAID} today` });
    expect(findSaid(SAID, from({ turns })).kind).toBe("missing");
    expect(findSaid(SAID, from({ turns, personWords: [row] })).kind).toBe(
      "found",
    );
  });

  test("words typed into the description hold after an edit only if the prompt held that text", () => {
    const row = typed({ source: "description", forText: `${SAID} today` });
    const at = (prompt: string, description: string): string =>
      findSaid(
        SAID,
        from({
          turns: [turn("launch", prompt)],
          personWords: [row],
          description,
        }),
      ).kind;
    expect(at(`Task: ${SAID} today`, "rewritten since")).toBe("found");
    expect(at(`Agent's rewrite: ${SAID}`, "rewritten since")).toBe("missing");
  });
});
