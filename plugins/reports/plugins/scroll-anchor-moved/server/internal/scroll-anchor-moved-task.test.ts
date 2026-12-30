import { expect, test } from "bun:test";
import { traceTable } from "./scroll-anchor-moved-task";

test("a frame of an old report, with no scroller box, renders blank cells", () => {
  const [head, rule, row] = traceTable([
    {
      t: 0,
      top: 10,
      visualTop: 11,
      scrollTop: 5,
      scrollHeight: 900,
      clientHeight: 400,
      height: 400,
      overflowAnchor: "",
    },
  ]);
  const cells = (line: string | undefined) => line?.split("|").length;
  expect(row).toBe("| 0 | 0.00 | 11 |  |  | 5 | 900 | 400 | 400 |  |");
  expect(cells(row)).toBe(cells(head));
  expect(cells(rule)).toBe(cells(head));
});
