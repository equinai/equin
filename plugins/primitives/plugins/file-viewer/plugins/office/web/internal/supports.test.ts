import { describe, expect, test } from "bun:test";
import type { FileSource } from "@plugins/infra/plugins/paths/plugins/file-systems/core";
import { supportsSlides } from "./supports";

const onDisk = (path: string): FileSource => ({ fs: "computer", path });

describe("supportsSlides", () => {
  test("offers presentations", () => {
    expect(supportsSlides(onDisk("/a/Deck.pptx"))).toBe("native");
    expect(supportsSlides(onDisk("/a/old.ppt"))).toBe("native");
    expect(supportsSlides(onDisk("/a/talk.odp"))).toBe("native");
  });

  test("not other files", () => {
    expect(supportsSlides(onDisk("/a/report.docx"))).toBe(false);
    expect(supportsSlides(onDisk("/a/notes.txt"))).toBe(false);
  });
});
