/**
 * Sound that is not speech, on the REAL speech host, the microphone a
 * recorded WAV of it (rain, keys, music — nothing played): the
 * `voice-mode/scripted` exhibit is turned on and listens; the voice surface
 * must say it hears sound that is not speech ("Hearing sound, not speech")
 * while the sound plays, and no turn may be sent.
 *
 * Usage:
 *   ./equin run plugins/conversations/plugins/conversation-view/plugins/voice-mode/e2e/noise-surface.ts \
 *     --wav <16 kHz mono WAV of a sound, no speech> [--look-at-ms 6000] [--listen-s 20] [--shot <png>]
 */

import {
  arg,
  boot,
  pathUrl,
  report,
  requireArg,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import { waitFor } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/plugins/page-ready/core";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";

export const e2e = {
  kind: "test",
  target: "build",
  writes: false,
  run: {
    manual: ["arguments"],
    why: "Needs a recorded WAV and the speech host's engines installed on this machine.",
  },
} satisfies E2eScript;

const wav = requireArg("wav", "usage: --wav <16 kHz mono WAV>");
const lookAtMs = Number(arg("look-at-ms", "6000"));
const listenMs = Number(arg("listen-s", "20")) * 1000;
const shot = arg("shot");

const r = report(`voice mode · sound, not speech · ${wav.split("/").at(-1)}`);
const STATE = "text=/^Session: /";
const NOISE = "Hearing sound, not speech";

await withBrowser(
  async ({ session }) => {
    const { page } = await session({ viewport: { width: 1000, height: 900 } });
    let micAt: number | null = null;
    page.on("websocket", (ws) => {
      if (!ws.url().includes("/ws/media/speech")) return;
      ws.on("framesent", ({ payload }) => {
        if (typeof payload !== "string") return;
        const m = JSON.parse(payload) as { t: string; capability?: string };
        if (m.t === "open" && m.capability === "transcribe")
          micAt = performance.now();
      });
    });
    await boot(page, pathUrl("/debug/exhibit/voice-mode/scripted"), {
      marker: STATE,
    });
    const state = page.locator(STATE).first();
    await page.getByRole("button", { name: "Turn on", exact: true }).click();
    const ready = await waitFor(
      async () => await state.innerText(),
      (t) => t.startsWith("Session: ready · ear: listening"),
      { timeoutMs: 60_000 },
    );
    r.ok(
      "the voice and the microphone open",
      ready.ok,
      await state.innerText(),
    );
    if (micAt === null) throw new Error("the microphone never opened");
    await page.waitForTimeout(
      Math.max(0, lookAtMs - (performance.now() - micAt)),
    );
    const said = await waitFor(
      async () => await page.getByText(NOISE).count(),
      (n) => n > 0,
      { timeoutMs: 3_000 },
    );
    r.ok(`the surface says "${NOISE}"`, said.ok, await state.innerText());
    if (shot) await page.screenshot({ path: shot });
    await page.waitForTimeout(
      Math.max(0, listenMs - (performance.now() - micAt)),
    );
    const sent = await page.locator("[data-sent-turn]").allInnerTexts();
    for (const t of sent)
      console.log(`sent: ${t.split("<voice-mode")[0]!.trim()}`);
    r.eq("no turn was sent", sent.length, 0);
  },
  { microphone: { wav } },
);

await r.finish();
