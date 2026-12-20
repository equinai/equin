/**
 * A conversation started by voice from Home: press the wave beside the
 * composer's mic, say what the agent should do, and the task is created with
 * those words (a spoken turn, with its `<voice-mode>` note), the conversation
 * opens with voice mode on, and the agent's reply is said.
 *
 * Two microphones meet here — the start's (page-level, it outlives Home) and
 * the conversation's — so the script checks the hand-over: a second turn said
 * while the task launches reaches the conversation ONCE, and what the
 * conversation's ear hears before it takes over is never sent.
 *
 * Default: the speech host STUBBED (as `scripted-reply.ts`: the page's speech
 * sockets answered here, the harness's scripted microphone) — the launch and
 * the agent are real (a Haiku-sized reply is asked for).
 * `--wav <file>`: the real engines, the microphone the WAV (Chromium's fake
 * capture; nothing is played on the speakers): what the user says is the
 * file's — say a short request, then a few seconds of silence. The timings
 * are the page's `voice-mode` log channel's
 * (`~/.equin/worktrees/<wt>/logs/voice-mode.jsonl`, "voice start" lines).
 *
 * Usage:
 *   ./equin run plugins/conversations/plugins/conversation-view/plugins/voice-mode/e2e/home-start.ts [--wav <file>] [--shots <dir>]
 */

import type { Page, WebSocketRoute } from "playwright";
import {
  arg,
  boot,
  fakeMicSpeaks,
  openDeployDb,
  pathUrl,
  report,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import { waitFor } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/plugins/page-ready/core";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";

export const e2e = {
  kind: "test",
  target: "build",
  writes: true,
  run: {
    manual: ["accounts"],
    why: "Files a task and spawns a real agent on this build (and, with --wav, needs the speech host's engines installed).",
  },
} satisfies E2eScript;

const wav = arg("wav");
const shots = arg("shots");
const r = report("voice mode · a conversation started by voice from Home");

const WAVE = "Voice mode — start an agent by talking";
const FIRST = ["Reply", "with", "only", "the", "word", "ready."];
const SECOND = ["Then", "say", "done."];
const SAMPLE_RATE = 24_000;
const FRAME = Buffer.alloc((SAMPLE_RATE / 1000) * 80 * 2);

/** One stubbed transcribe session: its own draft, made final by a settle. */
interface Ear {
  ws: WebSocketRoute;
  draft: string;
}

/** The script's voice is on: the stubbed host's voice detector hears speech. */
const speaking = { on: false };

const db = openDeployDb();
const since = new Date();
try {
  await withBrowser(
    async ({ session }) => {
      const { page } = await session({
        viewport: { width: 1100, height: 900 },
      });
      const ears: Ear[] = [];
      const says: { text: string; at: number }[] = [];
      if (!wav) {
        await page.routeWebSocket(/\/ws\/media\/speech/, (ws) => {
          let ear: Ear | null = null;
          /** Microphone samples this session received (16-bit). */
          let received = 0;
          ws.onMessage((message) => {
            if (typeof message !== "string") {
              // Microphone audio: while the script speaks, each frame is
              // speech to the host's voice detector (`voice`), on every ear
              // that hears the microphone, as the real host says it.
              const at = received;
              received += message.byteLength / 2;
              if (speaking.on && ear)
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
              ws.send(JSON.stringify({ t: "warming" }));
              if (m.capability === "transcribe") {
                ear = { ws, draft: "" };
                ears.push(ear);
                ws.send(JSON.stringify({ t: "ready" }));
              } else
                ws.send(
                  JSON.stringify({ t: "ready", sampleRate: SAMPLE_RATE }),
                );
            } else if (m.t === "settle" && ear) {
              if (ear.draft)
                ws.send(JSON.stringify({ t: "final", text: ear.draft }));
              ear.draft = "";
              ws.send(JSON.stringify({ t: "settled" }));
            } else if (m.t === "say" && m.id && m.text !== undefined) {
              says.push({ text: m.text, at: performance.now() });
              ws.send(JSON.stringify({ t: "started", id: m.id }));
              ws.send(FRAME);
              ws.send(JSON.stringify({ t: "spoken", id: m.id }));
            } else if (m.t === "stop") {
              ws.send(JSON.stringify({ t: "stopped" }));
            } else if (m.t === "finish") {
              ws.send(JSON.stringify({ t: "done" }));
            }
          });
        });
      }

      await boot(page, pathUrl("/agents"), {
        marker: `[aria-label="${WAVE}"]`,
        settleMs: 1000,
      });
      if (shots) await page.screenshot({ path: `${shots}/home-idle.png` });
      await page.getByRole("button", { name: WAVE, exact: true }).click();
      const surface = page.locator("[data-voice-surface]").first();

      if (wav) {
        r.note("pressed the wave; the WAV plays from the microphone's opening");
        const id = await conversationOpened(page, 120_000);
        r.ok("the conversation opened", id !== null, page.url());
        if (id === null) return;
        r.ok(
          "…with the voice surface in the prompt's place",
          await surface.isVisible(),
        );
        await page.waitForTimeout(90_000);
        await reportTurns(id);
        return;
      }

      // ── The start's ear opens on Home ─────────────────────────────────
      const listening = await waitFor(
        async () =>
          ears.length > 0 &&
          (await surface.getAttribute("data-voice-surface")) === "listening",
        (ok) => ok,
        { timeoutMs: 15_000 },
      );
      r.ok("Home shows the voice surface, listening", listening.ok);
      if (shots) await page.screenshot({ path: `${shots}/home-listening.png` });
      const startEar = ears[0]!;

      // ── The first turn: the task is created with it ───────────────────
      const firstEnd = await hear(page, startEar, FIRST, 3, shots);
      // Its pause ends the turn and the task launches ("Starting")…
      const launching = await waitFor(
        async () => await surface.getAttribute("data-voice-surface"),
        (tone) => tone === "working",
        { timeoutMs: 10_000, intervalMs: 50 },
      );
      r.ok("the first turn ends and the task launches", launching.ok);
      // …and what is said meanwhile is heard by the start's ear too: the
      // voice begins at once, before the engine has a word of it, so the
      // start must keep the microphone until the voice pauses.
      const convEarHears = (async () => {
        // The conversation's ear opens deferred while the user talks: it
        // hears the same words, which must never be sent.
        const opened = await waitFor(
          async () => ears.length,
          (n) => n >= 2,
          { timeoutMs: 15_000, intervalMs: 50 },
        );
        const convEar = ears[1];
        if (!opened.ok || !convEar) return false;
        convEar.ws.send(JSON.stringify({ t: "final", text: "Then say" }));
        convEar.draft = "done.";
        convEar.ws.send(JSON.stringify({ t: "partial", text: "done." }));
        return true;
      })();
      const secondEnd = await hear(page, startEar, SECOND, 1, undefined, 700);
      const id = await conversationOpened(page, 30_000);
      const openedAt = performance.now();
      r.ok("the conversation opened", id !== null, page.url());
      if (id === null) return;
      r.note(
        `end of speech → conversation open: ${Math.round(openedAt - firstEnd)} ms`,
      );
      const takeover = await waitFor(
        async () => await surface.isVisible(),
        (v) => v,
        { timeoutMs: 10_000 },
      );
      r.ok(
        "…with voice mode on (its surface in the prompt's place)",
        takeover.ok,
      );
      r.ok(
        "the conversation's own ear opened while the user still talked",
        await convEarHears,
        `${ears.length} ears`,
      );

      // ── The reply is said ─────────────────────────────────────────────
      const said = await waitFor(
        async () => says.length,
        (n) => n >= 1,
        { timeoutMs: 180_000, intervalMs: 500 },
      );
      r.ok(
        "the agent's reply reaches the voice",
        said.ok,
        says.map((s) => s.text).join(" | "),
      );
      if (said.ok)
        r.note(
          `end of speech → first sentence handed to the voice: ${Math.round(says[0]!.at - firstEnd)} ms (second turn ended ${Math.round(secondEnd - firstEnd)} ms after the first)`,
        );
      if (shots) await page.screenshot({ path: `${shots}/conversation.png` });
      await page.waitForTimeout(3000);
      await reportTurns(id);
    },
    { microphone: wav ? { wav } : "scripted" },
  );
} finally {
  await db.close();
}
await r.finish();

/** Words as the engine reports them: a draft growing, part final. Returns when the voice ended. */
async function hear(
  page: Page,
  ear: Ear,
  words: string[],
  finalAfter: number,
  shotsDir?: string,
  gapMs = 150,
): Promise<number> {
  let said = "";
  await fakeMicSpeaks(page, true);
  speaking.on = true;
  await page.waitForTimeout(300);
  for (const [i, w] of words.entries()) {
    said = said ? `${said} ${w}` : w;
    if (i + 1 === finalAfter) {
      ear.ws.send(JSON.stringify({ t: "final", text: said }));
      said = "";
      ear.ws.send(JSON.stringify({ t: "partial", text: "" }));
    } else ear.ws.send(JSON.stringify({ t: "partial", text: said }));
    ear.draft = said;
    await page.waitForTimeout(gapMs);
  }
  if (shotsDir) await page.screenshot({ path: `${shotsDir}/home-you.png` });
  speaking.on = false;
  await fakeMicSpeaks(page, false);
  return performance.now();
}

async function conversationOpened(
  page: Page,
  timeoutMs: number,
): Promise<string | null> {
  const opened = await waitFor(
    async () => /\/c\/(conv-[\w-]+)/.exec(page.url())?.[1] ?? null,
    (v) => v !== null,
    { timeoutMs, intervalMs: 200 },
  );
  return opened.ok ? opened.value : null;
}

/** The turns the conversation got: each said once, with its note. */
async function reportTurns(id: string): Promise<void> {
  const rows = await db.query<{ text: string; state: string }>(
    `SELECT text, state FROM conversation_turns
      WHERE conversation_id = $1 AND created_at >= $2 ORDER BY created_at`,
    [id, since],
  );
  for (const row of rows)
    r.note(`  [${row.state}] ${JSON.stringify(row.text.slice(0, 90))}`);
  r.ok(
    "the first turn is the task's first message, with its <voice-mode> note",
    rows[0] !== undefined &&
      (wav !== undefined || rows[0].text.startsWith(FIRST.join(" "))) &&
      rows[0].text.includes("<voice-mode"),
  );
  if (wav) return;
  const seconds = rows.filter((row) => row.text.startsWith(SECOND.join(" ")));
  r.eq("the turn said while it launched is sent once", seconds.length, 1);
  r.eq("…and nothing else (the deferred ear's words dropped)", rows.length, 2);
}
