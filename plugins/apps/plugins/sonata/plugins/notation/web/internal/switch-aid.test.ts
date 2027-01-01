import { expect, test } from "bun:test";
import { switchAid } from "./switch-aid";

const aids = [
  { id: "keyboard" },
  { id: "falling", needs: "keyboard" },
  { id: "band" },
];

test("an aid alone moves its own switch", () => {
  expect(switchAid(aids, "band", true)).toEqual({ band: true });
  expect(switchAid(aids, "falling", false)).toEqual({ falling: false });
  expect(switchAid(aids, "keyboard", true)).toEqual({ keyboard: true });
});

test("an aid brings the one it needs, and goes with it", () => {
  expect(switchAid(aids, "falling", true)).toEqual({
    falling: true,
    keyboard: true,
  });
  expect(switchAid(aids, "keyboard", false)).toEqual({
    falling: false,
    keyboard: false,
  });
});
