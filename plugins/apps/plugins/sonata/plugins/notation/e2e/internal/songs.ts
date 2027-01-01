import type { Page } from "playwright";
import {
  agentFetch,
  pathUrl,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";

// Songs written for the sheet's scripts, and what they read off the sheet.

const STEPS = ["C", "D", "E", "F", "G", "A", "B"];

/** The letters sharpened, in the order a signature writes them. */
const SHARPS = ["F", "C", "G", "D", "A", "E", "B"];

/**
 * `bars` bars of eighth notes over half notes, at 300 to the minute, the first
 * `repeat` of them played twice: a line lasts a few seconds. `sharps` signs at
 * the clef, each of their letters raised.
 */
export function pianoPiece({
  title,
  bars,
  repeat,
  sharps = 0,
}: {
  title: string;
  bars: number;
  repeat: number;
  sharps?: number;
}): string {
  const note = (step: string, octave: number, length: number, staff: number) =>
    `<note><pitch><step>${step}</step>${SHARPS.indexOf(step) < sharps ? "<alter>1</alter>" : ""}<octave>${octave}</octave></pitch><duration>${length}</duration><voice>${staff}</voice><type>${length === 1 ? "eighth" : "half"}</type><staff>${staff}</staff></note>`;
  const measures = Array.from({ length: bars }, (_, i) => {
    const right = Array.from({ length: 8 }, (_, n) =>
      note(STEPS[(i + n * 2) % 7]!, 4 + (n % 2), 1, 1),
    ).join("");
    const left = [0, 4].map((n) => note(STEPS[(i + n) % 7]!, 3, 4, 2)).join("");
    const attributes =
      i === 0
        ? `<attributes><divisions>2</divisions><key><fifths>${sharps}</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes><direction><sound tempo="300"/></direction>`
        : "";
    const end =
      i === repeat - 1
        ? `<barline location="right"><repeat direction="backward"/></barline>`
        : "";
    return `<measure number="${i + 1}">${attributes}${right}<backup><duration>8</duration></backup>${left}${end}</measure>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0"><work><work-title>${title}</work-title></work><identification><creator type="composer">Nobody</creator></identification><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1">${measures.join("")}</part></score-partwise>`;
}

/** Import a document as a library song, and answer the song's id. */
export async function importMusicXml(page: Page, xml: string): Promise<string> {
  const upload = await page.request.post(
    pathUrl(
      `/api/attachments?filename=piece.musicxml&mime=${encodeURIComponent("application/vnd.recordare.musicxml+xml")}`,
    ),
    {
      data: Buffer.from(xml),
      headers: { "content-type": "application/octet-stream" },
    },
  );
  if (!upload.ok())
    throw new Error(`upload: ${upload.status()} ${await upload.text()}`);
  const { id: attachmentId } = (await upload.json()) as { id: string };
  return createSong(page, "musicxml", { attachmentId });
}

/** A chord-grid song: no printed notation. */
export function createChordGrid(page: Page, title: string): Promise<string> {
  return createSong(page, "chord-grid", {
    title,
    composer: null,
    chordText: "C | G | Am | F",
    durationSec: 8,
    endBeat: 16,
  });
}

async function createSong(
  page: Page,
  source: string,
  data: unknown,
): Promise<string> {
  const res = await page.request.post(pathUrl(`/api/sonata/songs/${source}`), {
    data,
  });
  if (!res.ok())
    throw new Error(`create ${source}: ${res.status()} ${await res.text()}`);
  return ((await res.json()) as { id: string }).id;
}

export async function deleteSong(id: string): Promise<void> {
  // Not through the page: a script that threw has already closed it.
  const res = await agentFetch(`/api/sonata/songs/${id}`, { method: "DELETE" });
  if (!res.ok)
    throw new Error(`delete ${id}: ${res.status} ${await res.text()}`);
}

/** What the sheet shows at one instant. */
export interface SheetLook {
  /** When, in ms of the recording. */
  at: number;
  /** The line with the band on it, `null` while none has. */
  line: number | null;
  /** Where the band is on that line. */
  bandX: number;
  /** That line's top and bottom, in px from the stage's top. */
  top: number;
  bottom: number;
  stageHeight: number;
  scrollTop: number;
  /** Pages layout: the open page's number, and px of the next one that are down. */
  page: number | null;
  down: number;
  leaving: boolean;
}

/** Record the sheet on every frame for `ms`, keeping each change. */
export function watchSheet(page: Page, ms: number): Promise<SheetLook[]> {
  return page.evaluate(
    (ms) =>
      new Promise<SheetLook[]>((resolve) => {
        const out: SheetLook[] = [];
        let last = "";
        const start = performance.now();
        const look = (): Omit<SheetLook, "at"> | null => {
          const stage = document.querySelector(".sonata-sheet-stage");
          if (stage === null) return null;
          const box = stage.getBoundingClientRect();
          // In Pages, the open one's: another page may hold a band for a moment.
          const band = (
            document.querySelector('[data-page="open"]') ?? document
          ).querySelector(".sonata-sheet-band");
          const el = band?.closest<HTMLElement>("[data-sheet-line]");
          const at = el?.getBoundingClientRect();
          const next = document.querySelector<HTMLElement>(
            '[data-page="next"][data-turning]',
          );
          const clip = next && getComputedStyle(next).clipPath;
          const cut = clip
            ? Number(/inset\(0px 0px ([\d.]+)px/.exec(clip)?.[1] ?? 0)
            : null;
          const open =
            document.querySelector<HTMLElement>('[data-page="open"]');
          return {
            line: el ? Number(el.dataset.sheetLine) : null,
            bandX: band?.getBoundingClientRect().x ?? 0,
            top: at ? at.top - box.top : 0,
            bottom: at ? at.bottom - box.top : 0,
            stageHeight: box.height,
            scrollTop: stage.scrollTop,
            page: open ? Number(open.dataset.pageNumber) : null,
            down: cut === null ? 0 : next!.offsetHeight - cut,
            leaving: document.querySelector('[data-page="leaving"]') !== null,
          };
        };
        const tick = () => {
          const now = look();
          const key = JSON.stringify(now);
          if (now !== null && key !== last) {
            out.push({ ...now, at: performance.now() - start });
            last = key;
          }
          if (performance.now() - start < ms) requestAnimationFrame(tick);
          else resolve(out);
        };
        tick();
      }),
    ms,
  );
}

/** The lines played, in order, each once per visit. */
export function visits(looks: readonly SheetLook[]): number[] {
  const out: number[] = [];
  for (const { line } of looks)
    if (line !== null && line !== out.at(-1)) out.push(line);
  return out;
}

/** How many times the band went back along its line by more than a note. */
export function wentBack(looks: readonly SheetLook[]): number {
  let count = 0;
  let far = -Infinity;
  for (const l of looks) {
    if (l.line === null) continue;
    if (l.bandX < far - 60) {
      count++;
      far = l.bandX;
    } else far = Math.max(far, l.bandX);
  }
  return count;
}

/** The longest time the line played was off the screen, in ms. */
export function longestOff(looks: readonly SheetLook[]): number {
  let longest = 0;
  let since: number | null = null;
  for (const l of looks) {
    const off = l.top >= l.stageHeight || l.bottom <= 0;
    if (!off) since = null;
    else longest = Math.max(longest, l.at - (since ??= l.at));
  }
  return longest;
}

/** Wait for an engraved sheet that is not being made again. */
export async function sheetReady(page: Page): Promise<void> {
  await page
    .locator('[data-sheet="ready"] [data-sheet-line] svg')
    .first()
    .waitFor({ timeout: 60_000 });
}

/**
 * Choose the layout in the Sheet display section. It is the user's config, kept
 * between runs, so a script sets the one it starts from.
 */
export async function pickLayout(
  page: Page,
  layout: "Scroll" | "Pages",
): Promise<void> {
  await openSection(page, "Sheet display");
  await page.getByRole("radio", { name: layout, exact: true }).first().click();
  await page
    .locator(`[data-sheet-layout="${layout.toLowerCase()}"]`)
    .waitFor({ timeout: 10_000 });
}

/** A section's title row in the Song panel: the panel's folded rail has a button
 *  of the same name, which opens nothing of its own. */
export function sectionHeader(page: Page, label: string) {
  return page
    .getByRole("button", { name: label, exact: true })
    .and(page.locator("[aria-expanded]"));
}

/** Open a section of the Song panel. */
export async function openSection(page: Page, label: string): Promise<void> {
  const header = sectionHeader(page, label);
  await header.waitFor();
  if ((await header.getAttribute("aria-expanded")) === "false")
    await header.click();
}

/** A learning aid's switch. */
export function aidSwitch(page: Page, label: string) {
  return page.getByRole("switch", { name: label, exact: true });
}

/** Turn aids on or off, by the labels of their switches. */
export async function setAids(
  page: Page,
  aids: Readonly<Record<string, boolean>>,
): Promise<void> {
  await openSection(page, "Sheet display");
  for (const [label, on] of Object.entries(aids)) {
    const control = aidSwitch(page, label);
    await control.waitFor();
    if ((await control.getAttribute("aria-checked")) !== String(on))
      await control.click();
    await page
      .locator(`[role="switch"][aria-checked="${on}"]`)
      .and(control)
      .waitFor({ timeout: 5000 });
  }
}

/** Every aid a script may turn on, as they are at first. */
export const AIDS_AT_FIRST = {
  "Keyboard under each line": true,
  "Falling notes": false,
  "Piano beside the staff": true,
  "Eyes ahead": false,
  "Mark black keys": false,
  "Tint the key signature’s lines": false,
  "Explain signs and words": true,
  "Name notes, lines and spaces": true,
  "Show notes played together": true,
  "Key signature’s notes": true,
} as const;

/** A song of ours on the sheet, in `layout`, its aids as they are at first. */
export async function openSheet(
  page: Page,
  song: string,
  layout: "Scroll" | "Pages",
): Promise<void> {
  await page.goto(pathUrl(`/sonata/song/${song};lens=notation`));
  await sheetReady(page);
  await pickLayout(page, layout);
  await sheetReady(page);
  await setAids(page, AIDS_AT_FIRST);
  await page.waitForTimeout(600);
}

/** The line with the band on it, on the page that is open. */
export function playedLine(page: Page) {
  return page
    .locator("[data-sheet-line]")
    .filter({ has: page.locator(".sonata-sheet-band") })
    .first();
}

export interface NoteBox {
  id: string;
  /** Middle of its head, on the screen. */
  x: number;
  y: number;
}

/** The noteheads of a line, from left to right. */
export function noteBoxes(page: Page, line: number): Promise<NoteBox[]> {
  return page
    .locator(`[data-sheet-line="${line}"]`)
    .first()
    .evaluate((el) =>
      [...el.querySelectorAll(".sonata-sheet-line .note")]
        .map((n) => {
          const b = n.querySelector(".notehead")!.getBoundingClientRect();
          return { id: n.id, x: b.x + b.width / 2, y: b.y + b.height / 2 };
        })
        .sort((a, b) => a.x - b.x),
    );
}

export const playButton = (page: Page) =>
  page.getByRole("button", { name: "Play", exact: true });
export const pauseButton = (page: Page) =>
  page.getByRole("button", { name: "Pause", exact: true });
