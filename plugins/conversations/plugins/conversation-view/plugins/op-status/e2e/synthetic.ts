import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright";
import { spawnPassthrough } from "@plugins/infra/plugins/spawn/core";
import { waitFor } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/plugins/page-ready/core";

// The op-status e2es' shared half: driving `../scripts/synthetic-op.ts` (a real
// process writing the real op log) and reading the banner it shows up in.

const HELPER = join(import.meta.dir, "..", "scripts", "synthetic-op.ts");

// The panel's card, by its head.
export const OWN_HEAD = ".op-own";
const BANNER = `.part-card:has(${OWN_HEAD})`;
/** The row of one op, while the list is open. */
const rowOf = (opId: string): string => `${BANNER} [data-row-key="${opId}"]`;
// Log append → watcher → ingest → change feed → push → render.
export const LIVE_TIMEOUT_MS = 30_000;

export interface Synthetic {
  opId: string;
  /** Resolves when the helper exits. */
  exited: Promise<unknown>;
  /** Ask the helper to advance to step `n` (it watches its control file). */
  advance: (n: number) => void;
  kill: () => void;
  /** Wait until the helper has performed step `n`. */
  step: (n: number) => Promise<boolean>;
}

/**
 * Spawn the helper in `mode` (`run` — the scripted waits; `run-push` — a push
 * through its phases; `run-check` — a counted run; `run-asleep` — an op that
 * slept) for namespace `slug`, under `root/<tag>`. `extra` is appended to
 * its argv (e.g. `["--asleep-ms", "7200000"]`).
 */
export function startSynthetic(
  root: string,
  slug: string,
  tag: string,
  mode: "run" | "run-push" | "run-check" | "run-asleep" = "run",
  extra: string[] = [],
): Synthetic {
  const opId = `e2e-synthetic-${tag}-${crypto.randomUUID()}`;
  const dir = join(root, tag);
  mkdirSync(dir, { recursive: true });
  const ready = join(dir, "ready.json");
  let kill: ((s: NodeJS.Signals) => void) | undefined;
  const exited = spawnPassthrough(
    [
      process.execPath,
      HELPER,
      mode,
      "--slug",
      slug,
      "--op-id",
      opId,
      "--dir",
      dir,
      ...extra,
    ],
    {
      onSpawn: (c) => {
        kill = (s) => c.kill(s);
      },
    },
  );
  const readStep = async (): Promise<number> =>
    existsSync(ready)
      ? (JSON.parse(readFileSync(ready, "utf8")) as { step: number }).step
      : -1;
  return {
    opId,
    exited,
    advance: (n) => {
      // Whole-file via rename, so the helper never reads a torn write.
      const tmp = join(dir, "control.json.tmp");
      writeFileSync(tmp, JSON.stringify({ step: n }));
      renameSync(tmp, join(dir, "control.json"));
    },
    kill: () => kill?.("SIGKILL"),
    step: async (n) =>
      (await waitFor(readStep, (s) => s >= n, { timeoutMs: 20_000 })).ok,
  };
}

/** Close an op the log still has in flight, through the helper's reconciler stand-in. */
export async function closeSynthetic(opId: string): Promise<void> {
  const res = await spawnPassthrough([
    process.execPath,
    HELPER,
    "close",
    "--op-id",
    opId,
  ]);
  if (res.exitCode !== 0)
    throw new Error(`synthetic-op close ${opId} exited ${res.exitCode}`);
}

/**
 * What the panel says of one op of this conversation: the head and, while the
 * list is open, its row. The other rows are left out: they are whatever runs on
 * the machine, and another agent's build reads "Building" too.
 */
async function ownText(page: Page, opId: string): Promise<string> {
  const parts = await page
    .locator(`${BANNER} ${OWN_HEAD}, ${rowOf(opId)}`)
    .allInnerTexts();
  return parts.join("\n");
}

/** Show the panel's rows, if they are folded. */
export async function expandBanner(page: Page): Promise<void> {
  const head = page.locator(BANNER).locator('button[aria-expanded="false"]');
  if ((await head.count()) > 0) await head.first().click();
}

/** The tooltip shown now, whole and its current step's line; "" for none. */
async function tooltipText(page: Page): Promise<RowTooltip> {
  // The visible body: the role="tooltip" node is a hidden copy for screen readers.
  const tip = page.locator('[data-slot="tooltip-card"]:visible').first();
  if ((await tip.count()) === 0) return NO_TOOLTIP;
  const current = tip.locator(".op-tip-step:has(.font-semibold)");
  return {
    all: await tip.innerText(),
    current: (await current.allInnerTexts()).join("\n"),
  };
}

export interface RowTooltip {
  all: string;
  current: string;
}
const NO_TOOLTIP: RowTooltip = { all: "", current: "" };

/**
 * Put the pointer on an op's progress mark, wheeling the list to its row as a
 * person would: a scroll no input asked for is undone. False while it is not
 * there yet.
 */
async function hoverRow(page: Page, opId: string): Promise<boolean> {
  const panel = await page.locator(BANNER).first().boundingBox();
  if (panel === null) return false;
  const mark = await page
    .locator(`${rowOf(opId)} .op-segments`)
    .first()
    .boundingBox({ timeout: 1_000 })
    .catch((err: unknown) => {
      // Not drawn: the list draws only the rows near what it shows.
      if (err instanceof Error && err.name === "TimeoutError") return null;
      throw err;
    });
  if (mark !== null) {
    const at = { x: mark.x + mark.width / 2, y: mark.y + mark.height / 2 };
    const shown = await page.evaluate(
      ({ x, y, key }) =>
        document
          .elementFromPoint(x, y)
          ?.closest("[data-row-key]")
          ?.getAttribute("data-row-key") === key,
      { ...at, key: opId },
    );
    if (shown) {
      await page.mouse.move(at.x, at.y);
      return true;
    }
  }
  const middle = panel.y + panel.height / 2;
  await page.mouse.move(panel.x + 40, panel.y + panel.height - 40);
  await page.mouse.wheel(0, mark === null ? 200 : mark.y - middle);
  return false;
}

/**
 * The tooltip of an op's row in the open panel, once it passes; empty when it
 * never does. The rows above come and go, so the row is found again each time.
 */
export async function rowTooltip(
  page: Page,
  opId: string,
  ok: (tip: RowTooltip) => boolean,
): Promise<RowTooltip> {
  const shown = await waitFor(
    async () => ((await hoverRow(page, opId)) ? tooltipText(page) : NO_TOOLTIP),
    ok,
    { timeoutMs: LIVE_TIMEOUT_MS },
  );
  return shown.ok ? shown.value : NO_TOOLTIP;
}

/** Waits until what the panel says of one op of this conversation passes. */
export async function waitOwn(
  page: Page,
  opId: string,
  ok: (text: string) => boolean,
  timeoutMs = LIVE_TIMEOUT_MS,
) {
  return waitFor(() => ownText(page, opId), ok, { timeoutMs });
}
