/**
 * Voice mode, end to end over a scripted conversation: a spoken turn is sent
 * once, ending intact and with its `<voice-mode>` note; an utterance ending
 * on a filler is held, not sent; one the turn model judges unfinished waits
 * for the rest, and is sent as it is after the unfinished pause; the reply is said sentence by sentence —
 * never the reply on screen when it turned on, never code or a table, each
 * sentence once — and an open question is said with its options.
 *
 * Drives the `voice-mode/scripted` exhibit (a scripted partial message, no
 * agent) with the speech host STUBBED: the page's speech sockets
 * (`/ws/media/speech`, per-tab one-shot sockets, so `routeWebSocket` sees
 * them) are answered here.
 * - speak: `warming`, `ready`, and for each `say` a `started`, 80 ms of
 *   silence and `spoken`. Every `say` is recorded.
 * - transcribe: `warming`, `ready`, then the script's own `partial` /
 *   `final` words; each `settle` is answered with the draft made final and
 *   `settled`, as the engine does; each `judge` with the script's verdict
 *   (finished, unless a case says otherwise). The microphone is the harness's scripted
 *   one: it carries voice while the script's words are said, then silence —
 *   the pause that ends a turn is the voice's.
 *
 * Needs dictation and the voice set up on this machine (the exhibit's setup
 * reads the real dependency states); the host itself is never started.
 *
 * Usage:
 *   ./equin run plugins/conversations/plugins/conversation-view/plugins/voice-mode/e2e/scripted-reply.ts [--headed] [--shots <dir>]
 */

import type { WebSocketRoute } from "playwright";
import {
  arg,
  boot,
  fakeMicSpeaks,
  pathUrl,
  report,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import { waitFor } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/plugins/page-ready/core";
import { UNFINISHED_PAUSE_MS } from "../core";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";

export const e2e = {
  kind: "test",
  target: "build",
  writes: false,
  run: "auto",
} satisfies E2eScript;

/** `--shots <dir>`: screenshots of the surface listening and of a cut-in, for a before / after. */
const shots = arg("shots");
const r = report("voice mode · a spoken turn is sent, its reply said");

/** The exhibit's state line ("Session: … · ear: … · turn: … · setup: …"), its marker. */
const STATE = "text=/^Session: /";
const SAMPLE_RATE = 24_000;
/** 80 ms of mono s16le silence: one frame, as the host sends. */
const FRAME = Buffer.alloc((SAMPLE_RATE / 1000) * 80 * 2);

const EXPECTED = [
  "Sure, I looked at the build.",
  "It failed on the type check.",
  "The fix is one line.",
  "Should I push it?",
];

await withBrowser(
  async ({ session }) => {
    const { page } = await session({ viewport: { width: 1000, height: 900 } });

    const says: string[] = [];
    const opens: string[] = [];
    /** When each `stop` reached the voice's socket (performance clock of this script). */
    const stops: number[] = [];
    /** Frames per sentence: one (said at once) until a test needs the voice to go on playing. */
    let framesPerSentence = 1;
    let ear: WebSocketRoute | null = null;
    /** The engine's draft: made final by the next settle. */
    let draft = "";
    let settles = 0;
    /** What the turn model answers each `judge`: the chance the turn is finished. */
    let verdict = 0.9;
    let judges = 0;
    /** The script's voice is on: the host's voice detector hears speech. */
    let micVoiced = false;
    await page.routeWebSocket(/\/ws\/media\/speech/, (ws) => {
      /** Microphone samples this session received (16-bit). */
      let received = 0;
      ws.onMessage((message) => {
        if (typeof message !== "string") {
          // Microphone audio: while the voice is on, each frame is speech to
          // the host's voice detector, as the real host says (`voice`).
          const at = received;
          received += message.byteLength / 2;
          if (micVoiced && ws === ear)
            ws.send(JSON.stringify({ t: "voice", at }));
          return;
        }
        const m = JSON.parse(message) as {
          t: string;
          id?: string;
          text?: string;
          capability?: string;
        };
        if (m.t === "open") {
          opens.push(m.capability ?? "?");
          ws.send(JSON.stringify({ t: "warming" }));
          if (m.capability === "transcribe") {
            ear = ws;
            ws.send(JSON.stringify({ t: "ready" }));
          } else {
            ws.send(JSON.stringify({ t: "ready", sampleRate: SAMPLE_RATE }));
          }
        } else if (m.t === "judge") {
          judges += 1;
          ws.send(JSON.stringify({ t: "judged", complete: verdict }));
        } else if (m.t === "settle") {
          settles += 1;
          if (draft) ws.send(JSON.stringify({ t: "final", text: draft }));
          draft = "";
          ws.send(JSON.stringify({ t: "settled" }));
        } else if (
          m.t === "say" &&
          m.id !== undefined &&
          m.text !== undefined
        ) {
          says.push(m.text);
          ws.send(JSON.stringify({ t: "started", id: m.id }));
          for (let i = 0; i < framesPerSentence; i++) ws.send(FRAME);
          ws.send(JSON.stringify({ t: "spoken", id: m.id }));
        } else if (m.t === "stop") {
          stops.push(performance.now());
          ws.send(JSON.stringify({ t: "stopped" }));
        } else if (m.t === "finish") {
          ws.send(JSON.stringify({ t: "done" }));
        }
      });
    });
    /** Words as the engine reports them: a draft growing, then its first part final. Returns when the voice began. */
    const hear = async (
      words: string[],
      finalAfter: number,
    ): Promise<number> => {
      if (ear === null) throw new Error("no transcribe session is open");
      // The engine's draft goes on: words not settled yet are never dropped.
      let said = draft;
      // The voice first: an engine's draft always trails it.
      const voiceAt = performance.now();
      await fakeMicSpeaks(page, true);
      micVoiced = true;
      await page.waitForTimeout(300);
      for (const [i, w] of words.entries()) {
        said = said ? `${said} ${w}` : w;
        if (i + 1 === finalAfter) {
          ear.send(JSON.stringify({ t: "final", text: said }));
          said = "";
          ear.send(JSON.stringify({ t: "partial", text: "" }));
        } else {
          ear.send(JSON.stringify({ t: "partial", text: said }));
        }
        draft = said;
        await page.waitForTimeout(150);
      }
      micVoiced = false;
      await fakeMicSpeaks(page, false);
      return voiceAt;
    };

    await boot(page, pathUrl("/debug/exhibit/voice-mode/scripted"), {
      marker: STATE,
    });
    const state = page.locator(STATE).first();
    const sent = page.locator("[data-sent-turn]");
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });

    await button("Turn on").click();
    const ready = await waitFor(
      async () => await state.innerText(),
      (t) => t.startsWith("Session: ready · ear: listening"),
      { timeoutMs: 15_000 },
    );
    r.ok(
      "the voice and the microphone open",
      ready.ok,
      await state.innerText(),
    );
    if (shots) await page.screenshot({ path: `${shots}/listening.png` });
    r.eq("one speak and one transcribe session", opens.sort(), [
      "speak",
      "transcribe",
    ]);

    // ── A held utterance: ends on a filler, never sent ──────────────────
    await hear(["Run", "the", "build,", "and", "so"], 3);
    const held = await waitFor(
      async () => await state.innerText(),
      (t) => t.includes("turn: unfinished"),
      { timeoutMs: 5_000 },
    );
    r.ok(
      "an utterance ending on 'and so' is held",
      held.ok,
      await state.innerText(),
    );
    await page.waitForTimeout(1500);
    r.eq("…and not sent", await sent.count(), 0);

    // ── It goes on, and ends: sent once, the ending intact ─────────────
    const settlesBefore = settles;
    await hear(["check", "the", "logs", "please."], 2);
    const one = await waitFor(
      async () => await sent.count(),
      (n) => n >= 1,
      { timeoutMs: 5_000 },
    );
    r.ok("the turn is sent after the pause", one.ok);
    r.ok(
      "a pause asked the engine to settle",
      settles > settlesBefore,
      `${settles} settles`,
    );
    await page.waitForTimeout(1500);
    r.eq("sent once", await sent.count(), 1);
    const text = await sent.first().innerText();
    r.ok(
      "the held words and the ending, settled, are the turn's words",
      text.startsWith("Run the build, and so check the logs please."),
      text.slice(0, 80),
    );
    r.ok(
      "the turn carries one <voice-mode> note in English",
      (text.match(/<voice-mode language="en">/g) ?? []).length === 1 &&
        text.includes("Talk as on the phone") &&
        text.trimEnd().endsWith("</voice-mode>"),
      text.slice(text.indexOf("<voice-mode"), text.indexOf("<voice-mode") + 80),
    );

    // ── The reply streams in answer, and is said ────────────────────────
    const said = await waitFor(
      async () => says.length,
      (n) => n >= EXPECTED.length,
      { timeoutMs: 15_000 },
    );
    await page.waitForTimeout(1000);
    r.ok("every sentence reached the voice", said.ok, says.join(" | "));
    r.eq("the sentences said, in order, once each", says, EXPECTED);
    r.ok(
      "the reply on screen at turn-on was never said",
      !says.some((s) => s.includes("already on screen")),
      says.join(" | "),
    );
    r.ok(
      "no code or table was said",
      !says.some((s) => /never|\|/.test(s)),
      says.join(" | "),
    );

    // ── A question: said, then its options ──────────────────────────────
    await button("Ask a question").click();
    const asked = await waitFor(
      async () => says.length,
      (n) => n >= EXPECTED.length + 2,
      { timeoutMs: 5_000 },
    );
    await page.waitForTimeout(500);
    r.ok("the question was said", asked.ok, says.join(" | "));
    r.eq("the question, then its options, once", says.slice(EXPECTED.length), [
      "Should I push it now?",
      "Push now or Wait?",
    ]);

    // ── Talking over the voice ──────────────────────────────────────────
    // From here each sentence plays 3.2 s (silence: the stub's frames), so
    // there is a voice to talk over; the reply is written slowly, so the
    // agent is still writing when the user cuts in.
    framesPerSentence = 40;
    const intents = page.locator("[data-turn-intents]");
    const intentList = async (): Promise<string[]> =>
      (await intents.innerText())
        .replace(/^Turns: /, "")
        .split(", ")
        .filter((x) => x !== "none");
    const saysBefore = says.length;
    await button("Stream slowly").click();
    const playing = await waitFor(
      async () => says.length,
      (n) => n > saysBefore,
      { timeoutMs: 10_000 },
    );
    r.ok("a slow reply starts being said", playing.ok, says.join(" | "));
    // The prompt box is the user's side: it says the agent speaks, never
    // its words (the transcript follows them).
    const surface = page.locator("[data-voice-surface]").first();
    const speaking = await waitFor(
      async () => await surface.getAttribute("data-voice-surface"),
      (tone) => tone === "speaking",
      { timeoutMs: 5_000 },
    );
    const surfaceText = await surface.innerText();
    r.ok("the surface says the voice speaks", speaking.ok, surfaceText);
    r.ok(
      "…and draws none of the sentence being said",
      !surfaceText.includes(says.at(-1)!.split(" ").slice(0, 3).join(" ")),
      surfaceText,
    );
    if (shots)
      await page.screenshot({ path: `${shots}/speaking.png`, fullPage: true });

    // Its own echo: the sentence being said, heard back. Never a cut-in.
    const stopsBefore = stops.length;
    const sentBefore = await sent.count();
    await hear(["Sure,", "I", "looked", "at", "the", "build."], 6);
    await page.waitForTimeout(400);
    r.eq("the voice's own echo does not stop it", stops.length, stopsBefore);

    // A backchannel: "mm-hmm" while it talks. Never a cut-in, never a turn.
    await hear(["Mm-hmm."], 1);
    await page.waitForTimeout(400);
    r.eq("'mm-hmm' does not stop it", stops.length, stopsBefore);

    // Real words over it: the voice stops at once, they become the turn.
    const talking = hear(
      ["Wait,", "actually", "look", "at", "the", "report", "first."],
      4,
    );
    if (shots) {
      // The moment after the cut: the voice silenced, the user's words live.
      await waitFor(
        async () => stops.length,
        (n) => n > stopsBefore,
        {
          timeoutMs: 5_000,
        },
      );
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${shots}/cut-in.png`, fullPage: true });
    }
    const voiceAt = await talking;
    r.ok(
      "words over the voice stop it",
      stops.length > stopsBefore,
      `${stops.length - stopsBefore} stops`,
    );
    const cutMs =
      stops.length > stopsBefore ? stops[stopsBefore]! - voiceAt : NaN;
    r.ok(
      "…within a second of the first word",
      cutMs < 1000,
      `voice stopped ${Math.round(cutMs)} ms after the voice began`,
    );
    const cutTurn = await waitFor(
      async () => await sent.count(),
      (n) => n > sentBefore,
      { timeoutMs: 6_000 },
    );
    r.ok("what they said is sent as their turn", cutTurn.ok);
    r.eq(
      "echo and 'mm-hmm' never became turns",
      await sent.count(),
      sentBefore + 1,
    );
    const cutText = await sent.nth(sentBefore).innerText();
    r.ok(
      "the turn is the words said over the voice",
      cutText.startsWith("Wait, actually look at the report first."),
      cutText.slice(0, 80),
    );
    const heardLine = /heard up to: (.*?)\. If that/.exec(cutText)?.[1] ?? "";
    r.ok(
      "the agent is told how far the reply was heard — not to the end",
      heardLine !== "" && heardLine !== "the end",
      heardLine,
    );
    r.eq(
      "it reaches the agent at once (it was writing)",
      (await intentList()).at(-1),
      "send now",
    );

    // "Stop" alone: the voice stops, and so does the agent's turn.
    const busy = await waitFor(
      async () => says.length,
      (n) => n > saysBefore + 1,
      { timeoutMs: 10_000 },
    );
    r.ok(
      "the reply to the cut-in is being said",
      busy.ok,
      says.slice(saysBefore).join(" | "),
    );
    // The reply to that turn streamed fast and is done: a slow one to stop.
    const saysBeforeStop = says.length;
    await page.waitForTimeout(2_000);
    await button("Stream slowly").click();
    await waitFor(
      async () => says.length,
      (n) => n > saysBeforeStop,
      { timeoutMs: 15_000 },
    );
    const stopsBeforeStop = stops.length;
    const sentBeforeStop = await sent.count();
    await hear(["Stop."], 1);
    r.ok("'stop' stops the voice", stops.length > stopsBeforeStop);
    const stopped = await waitFor(intentList, (l) => l.at(-1) === "stop", {
      timeoutMs: 6_000,
    });
    r.ok("…and the agent's turn", stopped.ok, (await intentList()).join(", "));
    r.eq("'stop' is not sent as a turn", await sent.count(), sentBeforeStop);

    // ── A turn the model judges unfinished (a silent hesitation) ────────
    // Said at once from here, so no voice plays over what follows.
    framesPerSentence = 1;
    await page.waitForTimeout(2_000);
    verdict = 0.1;
    const judgesBefore = judges;
    const settlesBeforeHesitation = settles;
    const sentBeforeHesitation = await sent.count();
    await hear(["I", "want", "you", "to", "look"], 3);
    const waiting = await waitFor(
      async () => await state.innerText(),
      (t) => t.includes("turn: unfinished"),
      { timeoutMs: 3_000 },
    );
    r.ok(
      "a turn the model judges unfinished waits",
      waiting.ok && judges > judgesBefore,
      `${await state.innerText()} · ${judges - judgesBefore} judges`,
    );
    await page.waitForTimeout(1_500);
    r.eq(
      "…not sent during the hesitation",
      await sent.count(),
      sentBeforeHesitation,
    );
    r.eq("…and nothing settled for it", settles, settlesBeforeHesitation);
    verdict = 0.9;
    await hear(["at", "the", "logs."], 2);
    const went = await waitFor(
      async () => await sent.count(),
      (n) => n > sentBeforeHesitation,
      { timeoutMs: 5_000 },
    );
    r.ok("once it goes on and ends, it is sent", went.ok);
    r.ok(
      "…whole, as one turn",
      (await sent.nth(sentBeforeHesitation).innerText()).startsWith(
        "I want you to look at the logs.",
      ),
      (await sent.nth(sentBeforeHesitation).innerText()).slice(0, 60),
    );

    // ── Unfinished, then silence: sent as it is, after the bound ───────
    await page.waitForTimeout(2_000);
    verdict = 0.1;
    const sentBeforeTrail = await sent.count();
    await hear(["Never", "mind", "the"], 2);
    const quietAt = performance.now();
    const trailed = await waitFor(
      async () => await sent.count(),
      (n) => n > sentBeforeTrail,
      { timeoutMs: UNFINISHED_PAUSE_MS + 3_000 },
    );
    const waitedMs = performance.now() - quietAt;
    r.ok(
      `an unfinished turn with no voice after it is sent after ${UNFINISHED_PAUSE_MS} ms`,
      trailed.ok &&
        waitedMs >= UNFINISHED_PAUSE_MS - 300 &&
        waitedMs < UNFINISHED_PAUSE_MS + 2_000,
      `sent ${Math.round(waitedMs)} ms after the voice`,
    );
  },
  { microphone: "scripted" },
);

await r.finish();
