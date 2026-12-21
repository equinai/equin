import { describe, expect, test } from "vitest";
import type { Conversation as ConversationRecord } from "@plugins/tasks/plugins/tasks-core/core";
import { VoiceSessions } from "../internal/voice-sessions-store";

const conv = (id: string) =>
  ({ id, title: id }) as unknown as ConversationRecord;
const held = (s: VoiceSessions) =>
  s.held().map((h) => `${h.conversation.id}:${h.viewed ? "viewed" : "away"}`);

// The sessions above the conversation views: a switch must not unmount a
// session whose voice still speaks, and must let a quiet one go.
describe("voice sessions held above the views", () => {
  test("a viewed conversation's session lives; left quiet, it is let go", () => {
    const s = new VoiceSessions();
    const pane = Symbol("pane");
    const release_pane_a = s.view(pane, conv("a"));
    expect(held(s)).toEqual(["a:viewed"]);
    release_pane_a();
    expect(held(s)).toEqual([]);
  });

  test("left while busy, it lives on away until quiet", () => {
    const s = new VoiceSessions();
    const pane = Symbol("pane");
    const release_pane_a = s.view(pane, conv("a"));
    s.setBusy("a", true);
    release_pane_a();
    s.view(pane, conv("b"));
    expect(held(s)).toEqual(["a:away", "b:viewed"]);
    expect(s.away().map((v) => v.conversation.id)).toEqual(["a"]);
    s.setBusy("a", false);
    expect(held(s)).toEqual(["b:viewed"]);
    expect(s.away()).toEqual([]);
  });

  test("two panes of one conversation: one session, viewed until both leave", () => {
    const s = new VoiceSessions();
    const one = Symbol("one");
    const two = Symbol("two");
    const release_one_a = s.view(one, conv("a"));
    const release_two_a = s.view(two, conv("a"));
    expect(held(s)).toEqual(["a:viewed"]);
    release_one_a();
    expect(held(s)).toEqual(["a:viewed"]);
    release_two_a();
    expect(held(s)).toEqual([]);
  });

  test("only the first host over a transport runs the sessions", () => {
    const s = new VoiceSessions();
    const first = Symbol("first");
    const second = Symbol("second");
    const dropFirst = s.addHost(first);
    s.addHost(second);
    expect(s.runningHost()).toBe(first);
    dropFirst();
    expect(s.runningHost()).toBe(second);
  });

  test("Stop on an away voice reaches its session's silence", () => {
    const s = new VoiceSessions();
    const pane = Symbol("pane");
    const release_pane_a = s.view(pane, conv("a"));
    s.setBusy("a", true);
    release_pane_a();
    let silenced = 0;
    s.publish("a", {
      mode: { silence: () => (silenced += 1) },
      line: {},
    } as never);
    s.away()[0]!.silence();
    expect(silenced).toBe(1);
  });
});
