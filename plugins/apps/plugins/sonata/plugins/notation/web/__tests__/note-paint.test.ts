import { expect, test } from "vitest";
import { paintNotes } from "../internal/note-paint";

function sheet() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.innerHTML = `<g id="a" class="note"><g class="notehead"/></g><g id="b" class="note"><g class="notehead"/></g>`;
  const note = svg.querySelector<SVGElement>("#a")!;
  const head = note.querySelector<SVGElement>(".notehead")!;
  return { svg, look: () => [note.style.fill, head.style.fill] };
}

test("the note pointed at wins over the one sounding, and that over a mark", () => {
  const { svg, look } = sheet();
  const unpoint = paintNotes(
    svg,
    "pointed",
    new Map([["a", { color: "red" }]]),
  );
  const silence = paintNotes(
    svg,
    "sounding",
    new Map([["a", { color: "blue" }]]),
  );
  const unmark = paintNotes(
    svg,
    "marked",
    new Map([["a", { color: "gray", headOnly: true }]]),
  );
  expect(look()).toEqual(["red", ""]);
  unpoint();
  expect(look()).toEqual(["blue", ""]);
  silence();
  expect(look()).toEqual(["", "gray"]);
  unmark();
  expect(look()).toEqual(["", ""]);
});

test("a paint taken over is not undone by the one before", () => {
  const { svg, look } = sheet();
  const first = paintNotes(svg, "pointed", new Map([["a", { color: "red" }]]));
  paintNotes(svg, "pointed", new Map([["a", { color: "green" }]]));
  first();
  expect(look()).toEqual(["green", ""]);
});
