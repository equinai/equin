import type { ReactNode } from "react";
import { usePortalThemeScope } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import type { ColorScheme } from "@plugins/primitives/plugins/css/plugins/ui-kit/core";
import {
  AppThemeScopeProvider,
  useEnclosingAppThemeScope,
} from "./app-theme-scope";
import { useForcedColorScheme } from "./color-scheme";
import { ColorSchemeRegion } from "./color-scheme-region";
import { Theme } from "./theme";

/** What a popup opened from one place wears, as a value ({@link useCarriedTheme}). */
export interface CarriedThemeValue {
  /** The scope token; undefined outside every theme boundary (the desktop's). */
  scope: string | undefined;
  /** The app whose settings read in JS apply (`useEnclosingAppThemeScope`). */
  appScope: string | undefined;
  /**
   * A scheme forced by a region around the caller (`<ColorSchemeRegion>`).
   * Undefined when the scheme is just the scope's own, which is then followed
   * live: switching the app to light restyles what is already open.
   * Every app and fixed theme publishes its scheme; a scope with none published
   * takes the scheme of the place the content renders in.
   */
  forcedScheme: ColorScheme | undefined;
}

/**
 * The theme a popup opened from here would wear, as a value — for content that
 * renders in ANOTHER place of the React tree, where no context of the caller's
 * reaches it. Hand it to {@link CarriedTheme} there. Like any popup, it leaves
 * a sub-theme for the theme around it.
 */
export function useCarriedTheme(): CarriedThemeValue {
  const scope = usePortalThemeScope();
  const appScope = useEnclosingAppThemeScope();
  const forcedScheme = useForcedColorScheme();
  return { scope, appScope, forcedScheme };
}

/** Its children wear `theme`, wherever this renders. Generates no box, paints nothing. */
export function CarriedTheme({
  theme,
  children,
}: {
  theme: CarriedThemeValue;
  children: ReactNode;
}) {
  // Inside `<Theme>`, so the caller's app wins for settings over the one a
  // popup theme names, as for a popup opened in place. A caller outside every
  // app takes the named one.
  const content = (
    <AppThemeScopeProvider scope={theme.appScope}>
      {children}
    </AppThemeScopeProvider>
  );
  return (
    <Theme name={theme.scope} surface="none" className="contents">
      {theme.forcedScheme === undefined ? (
        content
      ) : (
        <ColorSchemeRegion scheme={theme.forcedScheme} className="contents">
          {content}
        </ColorSchemeRegion>
      )}
    </Theme>
  );
}
