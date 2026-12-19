import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { Inline } from "@plugins/primitives/plugins/css/plugins/inline/web";
import {
  rolePickClass,
  rolePickScope,
} from "@plugins/primitives/plugins/css/plugins/text/web";
import type { RolePart } from "@plugins/primitives/plugins/css/plugins/text/core";
import type { ReactNode } from "react";

export interface KbdProps {
  className?: string;
  children: ReactNode;
}

/**
 * The key's words: the overlay token group's `kbdRole` / `kbdEmphasis` /
 * `kbdFamily` (`ui/tokens/overlay`), named here by CSS var — the way any
 * component reads a token. The fallback is `kbdRole`'s default, drawn while
 * the token is unset.
 */
const KBD_TYPE: RolePart = {
  role: "--kbd-role",
  emphasis: "--kbd-emphasis",
  family: "--kbd-family",
  fallback: "2xs",
};

const KBD_TYPE_SCOPE = rolePickScope(KBD_TYPE);

/**
 * A keyboard shortcut badge. Draws nothing on touch (`touch:hidden`): a phone
 * has no keys to press, so every shortcut hint in a tooltip or a label goes
 * away in this one place.
 *
 * Its whole look is the theme's (the overlay group's `kbd*` tokens): fill,
 * border and ink (`bg-kbd`, `border-kbd-border`, `text-kbd-foreground`),
 * corners (`rounded-kbd`), height (`h-kbd`), inline padding (`px-kbd`) and the
 * type its words are set in (a role pick, never a size). An app restyles every
 * key badge in its theme, without touching its muted surfaces or borders.
 *
 * The pick is applied as `rolePickClass` on the key (base rung: the `2xs`
 * sub-scale it always was has no compact step), its scope on a box-less
 * wrapper, which serves both the CSS `if()` engines and the style-query
 * fallback (it reads the parent's vars). `font-mono font-medium` sit under
 * the pick's cascade layer: they draw the default where an engine has
 * neither, and a family or emphasis of `role` keeps them. Not `<Text pick>`:
 * in a single-line row (a search field) it would make the key a truncating
 * block leaf.
 */
export function Kbd({ className, children }: KbdProps) {
  return (
    <span className="contents" style={KBD_TYPE_SCOPE}>
      <Inline
        as="kbd"
        gap="xs"
        data-slot="kbd"
        className={cn(
          rolePickClass(KBD_TYPE.fallback, false),
          "font-mono font-medium ml-auto h-kbd select-none touch:hidden rounded-kbd border border-kbd-border bg-kbd px-kbd text-kbd-foreground",
          className,
        )}
      >
        {children}
      </Inline>
    </span>
  );
}
