import { readFileSync } from "@plugins/packages/plugins/timed-fs/core";
import { join } from "path";
import type { Check } from "@plugins/framework/plugins/tooling/core";
import { grepCode } from "@plugins/framework/plugins/tooling/plugins/checks/core";
import {
  collectWebSlotContributions,
  codegenPassOver,
} from "@plugins/framework/plugins/tooling/plugins/codegen/core";
import {
  asFsPath,
  asPluginId,
} from "@plugins/framework/plugins/plugin-id/core";
import type { FixedTheme, Theme, TokenGroupContribution } from "../core";
import { describeMiss, themeFloorMisses } from "./internal/contrast-floors";
import {
  SUB_THEME_CALL,
  readSubThemeId,
  uncontributedSubThemes,
  type DeclaredSubTheme,
} from "./internal/uncontributed";

// A sub-theme takes three steps — `defineSubTheme`, a `ThemeEngine.SubTheme`
// contribution, a `<Theme name={subThemeScope(…)}>` boundary — and skipping the
// middle one is silent: the region carries `data-theme-scope="sub:<id>"` but no
// block is ever painted for it, so it simply looks unstyled. This closes that
// gap: every declared sub-theme must be among the ones the browser registers.
// Generic: it reads the slot's contributions, never naming a contributor.

const SUB_THEME_SLOT = "ui.theme-engine.sub-theme";
const THEME_SLOT = "ui.theme-engine.theme";
const FIXED_THEME_SLOT = "ui.theme-engine.fixed-theme";
const TOKEN_GROUP_SLOT = "ui.theme-engine.token-group";
const THEME_ENGINE_PLUGIN = "ui.theme-engine";

const isTestFile = (path: string) =>
  /\.test\.tsx?$/.test(path) || path.includes("/__tests__/");

const subThemesContributed: Check = {
  id: "theme-engine:sub-themes-contributed",
  description:
    "every `defineSubTheme` is contributed through `ThemeEngine.SubTheme`, so the region wearing it is painted",
  outOfScope: ["research"],
  async run(ctx) {
    const pass = codegenPassOver(await ctx.repo());
    const root = pass.root;
    // Real-code calls only: grepCode masks comments and strings, so prose and
    // error messages naming `defineSubTheme(` are not calls.
    const calls = (
      await grepCode({
        root,
        pattern: SUB_THEME_CALL,
        grepArg: "defineSubTheme(",
        fixed: true,
      })
    ).filter((c) => !isTestFile(c.path));

    const declared: DeclaredSubTheme[] = [];
    const unreadable: string[] = [];
    for (const c of calls) {
      const id = readSubThemeId(
        readFileSync(join(root, c.path), "utf8"),
        c.line,
      );
      if (id === undefined) unreadable.push(`${c.path}:${c.line}`);
      else declared.push({ id, path: c.path, line: c.line });
    }
    if (unreadable.length > 0) {
      return {
        ok: false,
        message: `could not read the id of ${unreadable.length} \`defineSubTheme\` call(s):\n    ${unreadable.join("\n    ")}`,
        hint: 'Spell the id as the call\'s first key, a string literal: `defineSubTheme({ id: "…", label: "…", fragments: […] })`.',
      };
    }

    const { subThemes } = await collectWebSlotContributions(pass, {
      subThemes: SUB_THEME_SLOT,
    });
    const contributed = new Set(
      subThemes.flatMap(({ contribution: c }) =>
        typeof c.id === "string" ? [c.id] : [],
      ),
    );
    const missing = uncontributedSubThemes(declared, contributed);
    if (missing.length === 0) return { ok: true };
    return {
      ok: false,
      message: `${missing.length} sub-theme(s) declared but never contributed — a region wearing one is not painted:\n    ${missing
        .map((m) => `"${m.id}" (${m.path}:${m.line})`)
        .join("\n    ")}`,
      hint: "Add `ThemeEngine.SubTheme(<theSubTheme>)` to the `contributions` of the declaring plugin's web barrel (`@plugins/ui/plugins/theme-engine/web`). See plugins/ui/plugins/theme-engine/CLAUDE.md, Sub-themes.",
    };
  },
};

// Every code theme's colours drawn on a surface read there: a token's
// `contrastFloor` is enforced where the theme resolves, but a value the theme
// sets itself is kept as written — so a code theme that sets one under its
// floor would ship it unreadable in that scheme, silently. Generic: it
// resolves every contributed theme over every contributed token group, never
// naming one.
const CONTRAST_FLOORS = "theme-engine:contrast-floors";

const contrastFloors: Check = {
  id: CONTRAST_FLOORS,
  description:
    "every code theme's colours drawn on a surface (a token's `contrastFloor`) read on its surfaces in each scheme it paints",
  outOfScope: ["research"],
  exemptable: {
    [CONTRAST_FLOORS]:
      "the plugin's code theme paints a token under its contrast floor (unreadable text or chart marks in a scheme) — tracked as debt until its values are changed",
  },
  async run(ctx) {
    const pass = codegenPassOver(await ctx.repo());
    const { groups, themes, fixedThemes } = await collectWebSlotContributions(
      pass,
      {
        groups: TOKEN_GROUP_SLOT,
        themes: THEME_SLOT,
        fixedThemes: FIXED_THEME_SLOT,
      },
    );
    const specs = groups.map(
      ({ contribution }) =>
        (contribution as unknown as TokenGroupContribution).descriptor,
    );
    const contributed = [...themes, ...fixedThemes].map(
      ({ plugin, contribution }) => ({
        plugin,
        theme: contribution as unknown as Theme | FixedTheme,
      }),
    );
    const misses = themeFloorMisses(contributed, specs, THEME_ENGINE_PLUGIN);
    const exempt = await ctx.exempt(CONTRAST_FLOORS);
    const reported = misses.filter(
      (m) =>
        !exempt.skips(`plugins/${asFsPath(asPluginId(m.plugin))}/web/index.ts`),
    );
    if (reported.length === 0) return { ok: true };
    return {
      ok: false,
      message: `${reported.length} code-theme colour(s) under their contrast floor:\n    ${reported
        .map((m) => `${describeMiss(m)} (${m.plugin})`)
        .join("\n    ")}`,
      hint: "Change the value in the theme so it reads on the surfaces the theme paints (text 4.5:1, 3:1 under a hover or selected fill; a chart mark 3:1), or leave it out so the resolver derives one that does. See plugins/ui/plugins/theme-engine/CLAUDE.md, Contrast floors.",
    };
  },
};

export default [subThemesContributed, contrastFloors];
