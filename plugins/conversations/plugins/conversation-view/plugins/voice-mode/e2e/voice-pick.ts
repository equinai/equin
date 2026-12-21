/**
 * The voice picker: a voice picked on the surface speaks the next reply, and
 * the pick holds across a reload (it is the user's setting, `speechVoiceConfig`).
 *
 * Drives the `voice-mode/scripted` exhibit with the speech host STUBBED (as
 * `scripted-reply.ts`): each speak session's `open` names the voice it speaks
 * in, and each `say` is recorded against its session. Puts the voice that was
 * set back at the end.
 *
 * Usage:
 *   ./equin run plugins/conversations/plugins/conversation-view/plugins/voice-mode/e2e/voice-pick.ts
 */

import type { Page } from "playwright";
import {
  boot,
  pathUrl,
  report,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import { waitFor } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/plugins/page-ready/core";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";
import { SPEECH_VOICES } from "@plugins/media/plugins/speech/core";

export const e2e = {
  kind: "test",
  target: "build",
  writes: true,
  run: "auto",
} satisfies E2eScript;

const r = report("voice mode · a picked voice speaks next, and holds");
const STATE = "text=/^Session: /";
const SAMPLE_RATE = 24_000;
const FRAME = Buffer.alloc((SAMPLE_RATE / 1000) * 80 * 2);

/** Every speak session opened, in order: its voice, and what it was asked to say. */
interface SpeakSession {
  voice: string;
  says: string[];
}

async function stub(page: Page, sessions: SpeakSession[]): Promise<void> {
  await page.routeWebSocket(/\/ws\/media\/speech/, (ws) => {
    let mine: SpeakSession | null = null;
    ws.onMessage((message) => {
      if (typeof message !== "string") return;
      const m = JSON.parse(message) as {
        t: string;
        id?: string;
        text?: string;
        capability?: string;
        voice?: string;
      };
      if (m.t === "open") {
        ws.send(JSON.stringify({ t: "warming" }));
        if (m.capability === "speak") {
          mine = { voice: m.voice ?? "?", says: [] };
          sessions.push(mine);
          ws.send(JSON.stringify({ t: "ready", sampleRate: SAMPLE_RATE }));
        } else ws.send(JSON.stringify({ t: "ready" }));
      } else if (m.t === "say" && m.id !== undefined && mine !== null) {
        mine.says.push(m.text ?? "");
        ws.send(JSON.stringify({ t: "started", id: m.id }));
        ws.send(FRAME);
        ws.send(JSON.stringify({ t: "spoken", id: m.id }));
      } else if (m.t === "settle") {
        ws.send(JSON.stringify({ t: "settled" }));
      } else if (m.t === "stop") {
        ws.send(JSON.stringify({ t: "stopped" }));
      } else if (m.t === "finish") {
        ws.send(JSON.stringify({ t: "done" }));
      }
    });
  });
}

const labelOf = (id: string): string =>
  SPEECH_VOICES.find((v) => v.id === id)?.label ?? id;

await withBrowser(
  async ({ session }) => {
    const { page } = await session({ viewport: { width: 1000, height: 900 } });
    const sessions: SpeakSession[] = [];
    await stub(page, sessions);
    const url = pathUrl("/debug/exhibit/voice-mode/scripted");
    const state = page.locator(STATE).first();
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    // The voice pill: "Voice", then the speaker's name.
    const voiceButton = page.getByRole("button", { name: /^Voice/ });
    const turnOn = async (): Promise<void> => {
      await button("Turn on").click();
      const ready = await waitFor(
        async () => await state.innerText(),
        (t) => t.startsWith("Session: ready"),
        { timeoutMs: 15_000 },
      );
      if (!ready.ok)
        throw new Error(`voice never opened: ${await state.innerText()}`);
    };
    const pick = async (id: string): Promise<void> => {
      await voiceButton.click();
      await page.getByRole("radio", { name: labelOf(id), exact: true }).click();
      await page.keyboard.press("Escape");
    };

    await boot(page, url, { marker: STATE });
    await turnOn();
    const first = sessions.at(-1)!.voice;
    const other = SPEECH_VOICES.find(
      (v) => v.language === "en" && v.id !== first,
    )!.id;
    r.ok("the voice opens in the voice set", first.length > 0, first);

    // ── Pick another: the next session speaks in it ─────────────────────
    await pick(other);
    const reopened = await waitFor(
      async () => sessions.at(-1)!.voice,
      (v) => v === other,
      { timeoutMs: 10_000 },
    );
    r.ok(
      "picking a voice opens a session in it",
      reopened.ok,
      sessions.map((s) => s.voice).join(" → "),
    );
    r.ok(
      "…which introduces itself",
      sessions.at(-1)!.says[0] === `Hi, I'm ${labelOf(other)}.`,
      sessions.at(-1)!.says.join(" | "),
    );
    await button("Stream a reply").click();
    const said = await waitFor(
      async () => sessions.at(-1)!.says.length,
      (n) => n >= 5,
      { timeoutMs: 10_000 },
    );
    r.ok(
      "the next reply is said in the picked voice",
      said.ok && sessions.at(-1)!.voice === other,
      `${sessions.at(-1)!.voice}: ${sessions.at(-1)!.says.join(" | ")}`,
    );

    // ── Reload: the pick holds ──────────────────────────────────────────
    await boot(page, url, { marker: STATE });
    const before = sessions.length;
    await turnOn();
    r.ok("after a reload a new session opens", sessions.length > before);
    r.eq("…in the picked voice", sessions.at(-1)!.voice, other);
    r.ok(
      "the surface names it",
      (await voiceButton.innerText()).includes(labelOf(other)),
      await voiceButton.innerText(),
    );

    // Put the voice that was set back.
    await pick(first);
    await waitFor(
      async () => sessions.at(-1)!.voice,
      (v) => v === first,
      {
        timeoutMs: 10_000,
      },
    );
  },
  { microphone: "scripted" },
);

await r.finish();
