import type { FileSource } from "@plugins/infra/plugins/paths/plugins/file-systems/core";
import { PRESENTATIONS, officeExtensionOf } from "../../core";

/**
 * A presentation — by its name or, for a file named by its type only (a mail
 * part), by its declared type — is the Slides tab's.
 */
export function supportsSlides(file: FileSource): "native" | false {
  return officeExtensionOf(file, PRESENTATIONS) === null ? false : "native";
}
