import { describe, expect, test } from "bun:test";
import {
  assetPath,
  blob,
  defineEndpoint,
} from "@plugins/infra/plugins/endpoints/core";
import type { FileSource } from "@plugins/infra/plugins/paths/plugins/file-systems/core";
import {
  OFFICE_EXTENSIONS,
  PRESENTATIONS,
  isOfficeExtension,
  officeExtensionOf,
} from "./formats";
import { isOfficePdfKey } from "./office-pdf";

const onDisk = (path: string): FileSource => ({ fs: "computer", path });

const part = defineEndpoint({
  route: "GET /api/test/office-part/:id",
  response: blob(),
});

function attachment(path: string, contentType: string): FileSource {
  return {
    fs: "asset",
    asset: assetPath(part, { id: "1" }),
    path,
    contentType,
    trust: "untrusted",
  };
}

describe("officeExtensionOf(presentations)", () => {
  test("every presentation extension, by name, any case", () => {
    for (const ext of ["pptx", "ppsx", "potx", "pptm", "ppt", "pps", "odp"])
      expect<string | null>(
        officeExtensionOf(
          onDisk(`/a/Deck.${ext.toUpperCase()}`),
          PRESENTATIONS,
        ),
      ).toBe(ext);
  });

  test("not other office files", () => {
    for (const name of ["a.docx", "a.xlsx", "a.pdf", "a.key", "pptx"])
      expect(officeExtensionOf(onDisk(`/a/${name}`), PRESENTATIONS)).toBe(null);
  });

  test("a part named by its type only, under the extension its type maps to", () => {
    const cases: [string, string][] = [
      [
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "pptx",
      ],
      [
        "application/vnd.openxmlformats-officedocument.presentationml.slideshow",
        "ppsx",
      ],
      [
        "application/vnd.openxmlformats-officedocument.presentationml.template",
        "potx",
      ],
      ["application/vnd.ms-powerpoint.presentation.macroEnabled.12", "pptm"],
      ["application/vnd.ms-powerpoint", "ppt"],
      ['application/vnd.oasis.opendocument.presentation; charset="x"', "odp"],
    ];
    for (const [type, ext] of cases)
      expect<string | null>(
        officeExtensionOf(attachment("Attachment", type), PRESENTATIONS),
      ).toBe(ext);
  });

  test("the name wins over the type", () => {
    expect(
      officeExtensionOf(
        attachment("deck.odp", "application/vnd.ms-powerpoint"),
        PRESENTATIONS,
      ),
    ).toBe("odp");
  });

  test("a part of another type is not one", () => {
    expect(
      officeExtensionOf(
        attachment("Attachment", "application/pdf"),
        PRESENTATIONS,
      ),
    ).toBe(null);
  });
});

describe("validation", () => {
  test("the closed extension set", () => {
    expect<string[]>([...OFFICE_EXTENSIONS].sort()).toEqual(
      ["odp", "pps", "ppsx", "ppt", "pptm", "pptx", "potx"].sort(),
    );
    expect(isOfficeExtension("pptx")).toBe(true);
    expect(isOfficeExtension("PPTX")).toBe(false);
    expect(isOfficeExtension("docx")).toBe(false);
    expect(isOfficeExtension("pptx/../x")).toBe(false);
  });

  test("a key is 64 lowercase hex characters", () => {
    expect(isOfficePdfKey("0123456789abcdef".repeat(4))).toBe(true);
    expect(isOfficePdfKey("0123456789ABCDEF".repeat(4))).toBe(false);
    expect(isOfficePdfKey("a".repeat(63))).toBe(false);
    expect(isOfficePdfKey("a".repeat(65))).toBe(false);
    expect(isOfficePdfKey(`${"a".repeat(61)}../`)).toBe(false);
    expect(isOfficePdfKey("")).toBe(false);
  });
});
