import { Shortcuts } from "../slots";
import type { ShortcutDescriptor } from "./types";
import { parseCombo } from "./parse-keys";

/**
 * A static shortcut contribution. Its combo is checked here, in every build: a
 * combo that does not parse would never fire, so it fails as the barrel
 * evaluates (the build's barrel evaluation refuses it before it ships). Not
 * gated on `import.meta.env.DEV`: this runs at module top level, and under
 * Bun (barrel-import) that read is a load-time environment read.
 *
 * No flaw: `keys` is a string grammar a type cannot check.
 */
export function defineShortcut(descriptor: ShortcutDescriptor) {
  if (!parseCombo(descriptor.keys))
    throw new Error(
      `[shortcuts] defineShortcut "${descriptor.id}": invalid key combo "${descriptor.keys}" — it would never fire.`,
    );
  return Shortcuts.Shortcut(descriptor);
}
