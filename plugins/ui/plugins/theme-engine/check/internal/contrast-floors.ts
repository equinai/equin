import {
  DEFAULT_THEME_ID,
  resolveFixedTheme,
  resolveTheme,
  type ContrastMiss,
  type FixedTheme,
  type Theme,
  type TokenGroupSpec,
} from "../../core";

/** A code theme or fixed theme as contributed, with the plugin that contributed it. */
export interface ContributedTheme {
  plugin: string;
  theme: Theme | FixedTheme;
}

export interface ThemeFloorMiss {
  plugin: string;
  themeId: string;
  miss: ContrastMiss;
}

/**
 * Every contributed code theme's tokens still under their contrast floor,
 * resolved over the registered token groups exactly as a scope paints them:
 * a theme in both schemes, a fixed theme in the one scheme it wears.
 *
 * The Default theme is resolved as its contributor wrote it; when no plugin
 * contributes it, a bare one (every group's schema defaults) is resolved and
 * charged to `defaultPlugin`.
 */
export function themeFloorMisses(
  themes: readonly ContributedTheme[],
  groups: readonly TokenGroupSpec[],
  defaultPlugin: string,
): ThemeFloorMiss[] {
  const plain = themes.filter(
    (t): t is { plugin: string; theme: Theme } => !isFixed(t.theme),
  );
  const themesById = new Map<string, Theme>(
    plain.map(({ theme }) => [theme.id, theme]),
  );
  const out: ThemeFloorMiss[] = [];
  const add = (plugin: string, themeId: string, misses: ContrastMiss[]) => {
    for (const miss of misses) out.push({ plugin, themeId, miss });
  };
  if (!themesById.has(DEFAULT_THEME_ID)) {
    themesById.set(DEFAULT_THEME_ID, {
      id: DEFAULT_THEME_ID,
      label: "Default",
      source: "built-in",
      fragments: [],
    });
  }
  const owners = [
    ...(plain.some((t) => t.theme.id === DEFAULT_THEME_ID)
      ? []
      : [{ plugin: defaultPlugin, theme: themesById.get(DEFAULT_THEME_ID)! }]),
    ...plain,
  ];
  for (const { plugin, theme } of owners) {
    add(
      plugin,
      theme.id,
      resolveTheme(theme.id, themesById, groups).belowFloor,
    );
  }
  for (const { plugin, theme } of themes) {
    if (!isFixed(theme)) continue;
    add(
      plugin,
      theme.id,
      resolveFixedTheme(theme, groups).belowFloor.filter(
        (m) => m.scheme === theme.scheme,
      ),
    );
  }
  return out;
}

function isFixed(theme: Theme | FixedTheme): theme is FixedTheme {
  return "kind" in theme && theme.kind === "fixed-theme";
}

/** One line per miss, for the check's message. */
export function describeMiss({ themeId, miss }: ThemeFloorMiss): string {
  const where =
    miss.ratio === undefined
      ? ""
      : ` — ${miss.ratio.toFixed(2)}:1 on ${miss.worstOn ?? "?"}, needs ${miss.min ?? "?"}:1`;
  return `${themeId}: ${miss.groupId}.${miss.token} (${miss.scheme}) ${miss.reason}, ${miss.value}${where}`;
}
