/**
 * Leaving a conversation while its reply is said, on this machine's REAL
 * speech host, the microphone a recording (the harness's WAV microphone):
 * the `voice-mode/switch` exhibit, two conversations in one page held as
 * `VoiceModeSessions` holds them (the one shown viewed; the one left mounted
 * only while it has something to say).
 *
 * - A has voice mode on; its reply streams slowly. The user starts talking
 *   and switches to B while A's first sentences play: every sentence of A's
 *   reply — those not written yet at the switch included — is still heard,
 *   in order; the gap between two sentences is measured from what the
 *   page's player played (before and after the switch), and the audio frames
 *   the page received per sentence counted.
 * - A's microphone closes at the switch: the user talks for ~20 s while away
 *   and no turn reaches A. A's session lets go once quiet.
 * - Back to A: it listens again with no press, and the next thing the user
 *   says is sent to A.
 * - Back while A still speaks: the same session listens again (the mute
 *   kept), and the reply is heard whole across the round trip.
 * - One voice at a time: A (muted) speaking, left; in B a reply of B's own
 *   starts streaming (voice mode on in B), then — another time — B reads a
 *   message aloud: each time A is silenced before B's first sentence plays,
 *   and B's reply is said whole (it never yields to the voice left behind).
 *
 * Nothing is played on a speaker: the harness's Chromium has no audio output
 * (`--disable-audio-output`). The recording is made here with `say -o` (a
 * file, never played) and `afconvert` (macOS).
 *
 * Usage:
 *   ./equin run plugins/conversations/plugins/conversation-view/plugins/voice-mode/e2e/switch-away.ts
 */

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "playwright";
import {
  boot,
  pathUrl,
  report,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import { waitFor } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/plugins/page-ready/core";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";
import { speakableSentences } from "@plugins/media/plugins/speech/core";

export const e2e = {
  kind: "test",
  target: "build",
  writes: false,
  run: {
    manual: ["timing"],
    why: "Runs the real speech host (the voice and dictation set up on this machine), makes its recording with macOS say, and reports the gaps it measures.",
  },
} satisfies E2eScript;

const r = report("voice mode · switching conversation finishes the reply");

/** The exhibit's reply for A (exhibits/internal/switch.tsx), as the voice cuts it. */
const SWITCH_REPLY = `I looked at the failing build this morning. The type check stopped on the new import in the reader. The barrel did not export it yet, so I added the export. Then I ran every check again, and they all passed. The push is ready whenever you want it.`;
const A_SENTENCES = speakableSentences(SWITCH_REPLY, { closed: true });
const B_REPLY = `Here is the answer for the other conversation. The deploy finished an hour ago. Nothing else is waiting.`;
const B_SENTENCES = speakableSentences(B_REPLY, { closed: true });

// ── The recording ───────────────────────────────────────────────────────
/** Where the user starts talking, ms into the microphone: A's reply is playing by then. */
const AWAY_TALK_AT_MS = 14_000;
const AWAY_TALK =
  "Let me check something in the other conversation first. I want to see whether the deploy finished, and then I will look at the logs of the second run. Actually, give me a minute, I am reading the report now. It says the cache was cold, which explains the slow start.";
/** Silence between the talk while away and the turn said once back. */
const BETWEEN_MS = 16_000;
const BACK_TALK = "Okay, I am back. Please run the tests again.";
const RATE = 16_000;

function sayToPcm(dir: string, name: string, text: string): Int16Array {
  const aiff = join(dir, `${name}.aiff`);
  const wav = join(dir, `${name}.wav`);
  // A file only: `say -o` plays nothing.
  execFileSync("say", ["-o", aiff, text]);
  execFileSync("afconvert", [
    "-f",
    "WAVE",
    "-d",
    `LEI16@${RATE}`,
    "-c",
    "1",
    aiff,
    wav,
  ]);
  return pcmOfWav(readFileSync(wav));
}

function pcmOfWav(bytes: Buffer): Int16Array {
  let at = 12;
  while (at + 8 <= bytes.length) {
    const id = bytes.toString("ascii", at, at + 4);
    const size = bytes.readUInt32LE(at + 4);
    if (id === "data") {
      const data = bytes.subarray(at + 8, at + 8 + size);
      return new Int16Array(
        data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
      );
    }
    at += 8 + size + (size % 2);
  }
  throw new Error("switch-away: afconvert's WAV has no data chunk");
}

function wavOf(pcm: Int16Array): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcm.byteLength, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(RATE, 24);
  header.writeUInt32LE(RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcm.byteLength, 40);
  return Buffer.concat([
    header,
    Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength),
  ]);
}

const dir = mkdtempSync(join(tmpdir(), "switch-away-"));
const away = sayToPcm(dir, "away", AWAY_TALK);
const back = sayToPcm(dir, "back", BACK_TALK);
const silence = (ms: number) => new Int16Array((RATE * ms) / 1000);
const parts = [
  silence(AWAY_TALK_AT_MS),
  away,
  silence(BETWEEN_MS),
  back,
  silence(30_000),
];
const pcm = new Int16Array(parts.reduce((n, p) => n + p.length, 0));
let offset = 0;
for (const p of parts) {
  pcm.set(p, offset);
  offset += p.length;
}
const awayEndsMs = AWAY_TALK_AT_MS + (away.length / RATE) * 1000;
const backAtMs = awayEndsMs + BETWEEN_MS;
const wav = join(dir, "microphone.wav");
writeFileSync(wav, wavOf(pcm));
console.log(
  `recording: ${wav} — talk while away ${AWAY_TALK_AT_MS}–${Math.round(awayEndsMs)} ms, back ${Math.round(backAtMs)} ms`,
);

// ── The page ────────────────────────────────────────────────────────────
interface Heard {
  id: string;
  text: string;
  startAt: number;
  lastAt: number;
}

async function heardOf(page: Page, id: "A" | "B"): Promise<Heard[]> {
  const text = await page.locator(`[data-conv-heard="${id}"]`).innerText();
  return JSON.parse(text) as Heard[];
}

async function stateOf(page: Page, id: "A" | "B"): Promise<string> {
  return (
    await page
      .locator(`[data-conv-state="${id}"], [data-conv="${id}"]`)
      .first()
      .innerText()
  ).trim();
}

const pageNow = (page: Page) => page.evaluate(() => performance.now());

await withBrowser(
  async ({ session }) => {
    const { page } = await session({ viewport: { width: 1000, height: 900 } });
    /** When the microphone first opened: the recording's start (this script's clock). */
    let micAt: number | null = null;
    /** Speak sockets in the order they opened: A's first, then B's. */
    let speakSockets = 0;
    /** Per speak socket: frames received per sentence id, and when each `stop` went. */
    const frames = new Map<number, Map<string, number>>();
    const stops = new Map<number, number[]>();
    page.on("websocket", (ws) => {
      if (!ws.url().includes("/ws/media/speech")) return;
      let index: number | null = null;
      let current: string | null = null;
      ws.on("framesent", ({ payload }) => {
        if (typeof payload !== "string") return;
        const m = JSON.parse(payload) as { t: string; capability?: string };
        if (m.t === "open" && m.capability === "transcribe" && micAt === null)
          micAt = performance.now();
        if (m.t === "open" && m.capability === "speak") {
          index = speakSockets++;
          frames.set(index, new Map());
          stops.set(index, []);
        }
        if (m.t === "stop" && index !== null)
          stops.get(index)!.push(performance.now());
      });
      ws.on("framereceived", ({ payload }) => {
        if (index === null) return;
        if (typeof payload !== "string") {
          if (current !== null) {
            const of = frames.get(index)!;
            of.set(current, (of.get(current) ?? 0) + 1);
          }
          return;
        }
        const m = JSON.parse(payload) as { t: string; id?: string };
        if (m.t === "started" && m.id) current = m.id;
        if (m.t === "spoken") current = null;
      });
    });

    await boot(page, pathUrl("/debug/exhibit/voice-mode/switch"), {
      marker: '[data-conv-state="A"]',
    });
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    const sentTurns = async () =>
      await page.locator("[data-sent-turn]").allInnerTexts();

    // ── A on, its reply streaming ────────────────────────────────────
    await button("Turn on A").click();
    const ready = await waitFor(
      async () => await stateOf(page, "A"),
      (t) => t.includes("session ready · ear listening"),
      { timeoutMs: 90_000 },
    );
    r.ok("A's voice and microphone open", ready.ok, await stateOf(page, "A"));
    if (!ready.ok || micAt === null) return;
    // The reply starts ~2.5 s before the user talks, so the switch lands in
    // its first sentences however warm the engines are.
    const streamIn = AWAY_TALK_AT_MS - 2_500 - (performance.now() - micAt);
    if (streamIn > 0) await page.waitForTimeout(streamIn);
    await button("Stream A's reply").click();
    const firstHeard = await waitFor(
      async () => await heardOf(page, "A"),
      (h) => h.length >= 1,
      { timeoutMs: 30_000 },
    );
    r.ok("A's reply starts playing", firstHeard.ok);

    // ── Switch to B while A speaks and the user starts talking ───────
    const switchInMs = AWAY_TALK_AT_MS + 300 - (performance.now() - micAt);
    if (switchInMs < 0)
      throw new Error(
        `A's reply started ${Math.round(-switchInMs)} ms too late for the recording's talk at ${AWAY_TALK_AT_MS} ms: the engines took too long to open`,
      );
    await page.waitForTimeout(switchInMs);
    const heardAtSwitch = (await heardOf(page, "A")).length;
    const switchAt = await pageNow(page);
    await button("Show B").click();
    r.ok(
      "the switch lands while A still has sentences to say",
      heardAtSwitch < A_SENTENCES.length,
      `${heardAtSwitch} of ${A_SENTENCES.length} heard`,
    );
    const awayState = await waitFor(
      async () => await stateOf(page, "A"),
      (t) => t.includes("away") && !t.includes("ear listening"),
      { timeoutMs: 5_000 },
    );
    r.ok("A's microphone closes at the switch", awayState.ok, awayState.value);

    // A finishes its reply, then lets go.
    const gone = await waitFor(
      async () => await stateOf(page, "A"),
      (t) => t.includes("not mounted"),
      { timeoutMs: 60_000 },
    );
    r.ok("A lets go once its reply is said", gone.ok, gone.value);
    const heardA = await heardOf(page, "A");
    r.eq(
      "every sentence of A's reply is heard, in order",
      heardA.map((h) => h.text),
      A_SENTENCES,
    );
    const gaps = heardA.slice(1).map((h, i) => ({
      after: h.startAt > switchAt,
      ms: Math.round(h.startAt - heardA[i]!.lastAt),
    }));
    const before = gaps.filter((g) => !g.after).map((g) => g.ms);
    const after = gaps.filter((g) => g.after).map((g) => g.ms);
    console.log(
      `gaps between sentences before the switch (ms): ${before.join(", ") || "none"}`,
    );
    console.log(
      `gaps between sentences after the switch (ms): ${after.join(", ")}`,
    );
    r.ok(
      "no gap after the switch longer than 1 s",
      after.length > 0 && Math.max(...after) <= 1000,
      `max ${Math.max(...after)} ms`,
    );
    const aFrames = [...(frames.get(0)?.values() ?? [])];
    console.log(
      `audio frames the page received per sentence of A: ${aFrames.join(", ")}`,
    );
    r.ok(
      "the page received audio for every sentence of A",
      aFrames.length >= A_SENTENCES.length && aFrames.every((n) => n > 0),
      aFrames.join(", "),
    );

    // The user talks while away: nothing reaches A.
    const talkEndsIn = awayEndsMs + 2_000 - (performance.now() - micAt);
    if (talkEndsIn > 0) await page.waitForTimeout(talkEndsIn);
    r.eq("no turn is sent while the user is away", await sentTurns(), []);

    // ── Back to A: listening again, no press ─────────────────────────
    const backIn = backAtMs - 4_000 - (performance.now() - micAt);
    if (backIn > 0) await page.waitForTimeout(backIn);
    await button("Show A").click();
    const listening = await waitFor(
      async () => await stateOf(page, "A"),
      (t) => t.includes("ear listening") && t.includes("viewed"),
      { timeoutMs: 15_000 },
    );
    r.ok(
      "back on A it listens again, with no press",
      listening.ok,
      listening.value,
    );
    const turn = await waitFor(sentTurns, (t) => t.length > 0, {
      timeoutMs: 30_000,
    });
    r.ok(
      "what the user says once back is sent to A",
      turn.ok && turn.value.every((t) => t.startsWith("A: ")),
      turn.value.join(" | "),
    );

    // ── Back while A still speaks: the same session listens again ─────
    await button("Mute A").click();
    let heardBefore = (await heardOf(page, "A")).length;
    await button("Stream A's reply").click();
    await waitFor(
      async () => await heardOf(page, "A"),
      (h) => h.length > heardBefore,
      { timeoutMs: 30_000 },
    );
    await button("Show B").click();
    await page.waitForTimeout(1_500);
    const stillAway = await stateOf(page, "A");
    r.ok(
      "left mid-reply, A is still held, its microphone closed",
      stillAway.includes("away") && !stillAway.includes("ear listening"),
      stillAway,
    );
    await button("Show A").click();
    const relistening = await waitFor(
      async () => await stateOf(page, "A"),
      (t) => t.includes("ear listening") && t.includes("viewed"),
      { timeoutMs: 15_000 },
    );
    r.ok(
      "back while it still speaks: the same session listens again, still muted",
      relistening.ok && relistening.value.includes("muted"),
      relistening.value,
    );
    const quietAgain = await waitFor(
      async () => await stateOf(page, "A"),
      // The busy mark (the line's end), not the ear's "turn quiet".
      (t) => /· quiet$/.test(t),
      { timeoutMs: 60_000 },
    );
    const secondReply = (await heardOf(page, "A")).slice(heardBefore);
    r.eq(
      "and the reply is heard whole across the round trip",
      secondReply.map((h) => h.text),
      A_SENTENCES,
    );
    r.ok("A goes quiet", quietAgain.ok);

    // ── One voice at a time: B's own reply takes the voice from A ─────
    // A (muted), left while speaking; B turns voice mode on and its reply
    // starts streaming — with no whole sentence yet, it must not yield to A.
    heardBefore = (await heardOf(page, "A")).length;
    await button("Stream A's reply").click();
    await waitFor(
      async () => await heardOf(page, "A"),
      (h) => h.length > heardBefore,
      { timeoutMs: 30_000 },
    );
    await button("Show B").click();
    await button("Turn on B").click();
    await waitFor(
      async () => await stateOf(page, "B"),
      (t) => t.includes("session ready · ear listening"),
      { timeoutMs: 60_000 },
    );
    await button("Mute B").click();
    let aSockets = speakSockets;
    const aStopsOf = (below: number) =>
      [...stops.entries()]
        .filter(([i]) => i < below)
        .reduce((n, [, s]) => n + s.length, 0);
    let aStopsBefore = aStopsOf(aSockets);
    const bHeardBefore = (await heardOf(page, "B")).length;
    await button("Stream B's reply").click();
    const bReply = await waitFor(
      async () => (await heardOf(page, "B")).slice(bHeardBefore),
      (h) => h.length >= B_SENTENCES.length,
      { timeoutMs: 60_000 },
    );
    r.eq(
      "B's whole reply is said",
      bReply.value.map((h) => h.text),
      B_SENTENCES,
    );
    r.ok(
      "A, left, was silenced when B's reply began",
      aStopsOf(aSockets) > aStopsBefore,
    );
    let aLast = Math.max(...(await heardOf(page, "A")).map((h) => h.lastAt));
    let bFirst = bReply.value[0]!.startAt;
    console.log(
      `B's reply: A's last frame heard ${Math.round(bFirst - aLast)} ms before B's first sentence`,
    );
    r.ok("A and B's reply never overlap", aLast <= bFirst);
    const aLetGo = await waitFor(
      async () => await stateOf(page, "A"),
      (t) => t.includes("not mounted"),
      { timeoutMs: 15_000 },
    );
    r.ok("A lets go", aLetGo.ok, aLetGo.value);

    // ── One voice at a time: Read aloud in B takes the voice from A ───
    await button("Show A").click();
    await waitFor(
      async () => await stateOf(page, "A"),
      (t) => t.includes("session ready · ear listening"),
      { timeoutMs: 30_000 },
    );
    heardBefore = (await heardOf(page, "A")).length;
    await button("Stream A's reply").click();
    await waitFor(
      async () => await heardOf(page, "A"),
      (h) => h.length > heardBefore,
      { timeoutMs: 30_000 },
    );
    await button("Show B").click();
    // Every speak socket open now but B's is A's (B's opened before).
    aSockets = speakSockets;
    aStopsBefore = aStopsOf(aSockets);
    const bBefore = (await heardOf(page, "B")).length;
    await button("Read B aloud").click();
    const bHeard = await waitFor(
      async () => (await heardOf(page, "B")).slice(bBefore),
      (h) => h.length >= 1,
      { timeoutMs: 30_000 },
    );
    r.ok("B's message plays", bHeard.ok);
    const aGone = await waitFor(
      async () => await stateOf(page, "A"),
      (t) => t.includes("not mounted"),
      { timeoutMs: 10_000 },
    );
    r.ok("A, left, is silenced and lets go", aGone.ok, aGone.value);
    r.ok(
      "A's voice was stopped when B took the voice",
      aStopsOf(aSockets) > aStopsBefore,
    );
    aLast = Math.max(...(await heardOf(page, "A")).map((h) => h.lastAt));
    bFirst = bHeard.value[0]!.startAt;
    console.log(
      `Read aloud: A's last frame heard ${Math.round(bFirst - aLast)} ms before B's first sentence`,
    );
    r.ok(
      "the two voices never overlap",
      aLast <= bFirst,
      `${Math.round(bFirst - aLast)} ms apart`,
    );
  },
  { microphone: { wav } },
);

await r.finish();
