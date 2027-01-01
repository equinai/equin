# sidebar-metrics

The sizes of the app-shell sidebar's chrome, as one token group: the panel
width and a nav row's height, inline padding, icon size and icon-to-label gap.

Not its type. A nav row's label is the `label` role (`text-label`, from
`tokens/type-scale`), so it follows the theme's role ladder and `--font-scale`
like every other label; a theme that wants different sidebar text sets the
`label` role. This group once carried `sidebarLabelSize` / `LineHeight` /
`Weight` — component-named type tokens, deleted with the closed role ladder
(`research/2026-09-27-global-type-scale-role-ladder.md`); the
`type-scale:closed-role-ladder` check now fails if any token group other than
type-scale declares a font size, line height or weight.

A sidebar draws two kinds of section head, and both read the same heading
tokens: a pane section's (`SidebarGroupLabel`, drawn by app-shell's
`SidebarPaneSection`: "Tags", "Sites") and a nav group's (the layout's header
node in a sidebar, reorder's `HeaderBox`: "Views", "More").

- Case and tracking: `sidebarHeadingCase` (`none` | `upper`, read by a style
  query) and `sidebarHeadingTracking` (`tracking-sidebar-heading`; unset by
  default, so the head inherits its letter spacing), applied as ui-kit's
  `SIDEBAR_HEADING_CLASS`. A picked rung with its own tracking (display,
  headline, title, heading) keeps it: the pick's layer outranks the utility.
- Type: a pick, in the shape of DataView's per-part picks —
  `sidebarHeadingRole` (a rung of the closed ladder), `sidebarHeadingEmphasis`
  (a shared weight, default `role` = the rung's own) and `sidebarHeadingFamily`
  (default `role`). Names, never sizes, so the ladder stays closed. The role
  defaults to `initial` (unset): each head keeps the rung it always drew —
  `label` for a pane section's, `group` for a nav group's. A theme that sets
  it gives both the same type. `SIDEBAR_HEADING_PICKS.section` / `.group`
  (core) are the two `RolePart`s; each site puts `rolePickScope` on the head's
  parent (the style-query fallback reads the parent's vars) and
  `rolePickClass` on the head. ui-kit's `SidebarGroupLabel` cannot apply the
  pick itself — text web imports ui-kit — so it keeps `text-label`, the
  fallback a bare use draws.

A nav row (ui-kit `SidebarMenuButton`, which the app-shell nav row draws):

- Box: `sidebarRowHeight`, `sidebarRowPadX`, `sidebarRowPadEnd` (the inset at
  its end; unset, the same as at its start), `sidebarRowPadY`
  (`py-sidebar-row`, default `var(--space-sm)`), icon `sidebarIconSize` /
  `sidebarIconGap`. Its corners are shape's `radiusNavRow` (`rounded-nav-row`,
  default the `rounded-md` step), shared with view-list and tree rows.
- The current row's weight: `sidebarActiveEmphasis`, a `PICK_EMPHASES` name
  (default `medium`, the weight it was always forced to; `role` keeps the
  row's own rung weight, so the current row differs only by its fill and ink —
  sidebar-palette `sidebarActive` / `sidebarActiveForeground`). Read by a
  container style query per name (ui-kit `SIDEBAR_ACTIVE_EMPHASIS_CLASS`); an
  engine without style queries draws `medium`.

Both heads' box: `sidebarHeadingHeight` (a length, padding included — the icon
rail folds a pane section's head away by a negative margin of it) and
`sidebarHeadingPad` (a `padding` shorthand). Unset (`initial`, the default),
each keeps its own: `2rem` / `0 var(--space-sm)` for a pane section's
(`SidebarGroupLabel`), the row's `p-row` for a nav group's. A pane section also
adds `sidebarSectionPadTop` above its head (default `var(--space-sm)`; `0px`
spaces both kinds alike). A nav group head's hover fill is sidebar-palette
`sidebarHeadingHover`. A mock head that is a bare 13px line, 18px above,
6px below and 10px in is `calc(13px + 24px)` + `18px 10px 6px`. Both heads' ink is
sidebar-palette `sidebarHeadingForeground` (default
`initial`: each keeps its own — the sidebar text at 70% for a pane section's,
`groupForeground` for a nav group's).

A tree in the sidebar (a tag tree) is the tree primitive's row, themed by the
tree's own tokens, not this group's: ink color-palette `treeRowForeground`,
end inset density `treeRowPadEnd`, icon density `treeIconSize`, height
`treeRowH`, gap `treeRowGap` (see `primitives/tree`).

A sidebar count — a nav row's, a pane section head's, a tag-tree row's — is
data the row draws (app-shell `nav-count`, "Inbox 12"), themed here and in
sidebar-palette:

- Type: a pick, as the heads' — `sidebarCountRole` (default `initial`: the
  `caption` rung), `sidebarCountEmphasis` (default `control`: the control
  role's weight, so the unset count is `<Text variant="count">` in every
  theme),
  `sidebarCountFamily` (default `role`). `SIDEBAR_COUNT_PICK` (core) is its
  `RolePart`. An 11px semibold count is `2xs` + `semibold`.
- Box: `sidebarCountHeight` (default `auto`) and `sidebarCountPad` (a
  `padding` shorthand, default `0px`), via `h-sidebar-count` /
  `p-sidebar-count`; corners `sidebarCountRadius` (default a pill).
- Colour: sidebar-palette `sidebarCount` (fill, default `transparent`) and
  `sidebarCountForeground` (default the faint text).

- An `attention` count (the one to look at — an inbox's) has its own
  `sidebarCountAttentionRole` / `Emphasis` / `Height` / `Pad` / `Radius`
  (and palette `sidebarCountAttention*`), each defaulting to the plain
  count's value. Mist draws its waiting backlog as a chip this way (`tag`,
  `role`, chip padding, `calc(var(--radius) * 0.8)`).
  `SIDEBAR_COUNT_ATTENTION_PICK` is its `RolePart`.

A mock's amber `15px`-tall Inbox pill padded `1px 7px`, beside plain numbers,
is `sidebarCountAttentionHeight: "15px"`, `sidebarCountAttentionPad: "1px
7px"`, `sidebarCountAttentionRole: "2xs"`, `sidebarCountAttentionEmphasis: "semibold"` plus the attention fill.

The brand (app-launcher's header form): its mark sits in a tile —
`sidebarBrandTileSize` (default `var(--control-height-md)`, the icon
button's), `sidebarBrandTileRadius` (default `var(--radius-control)`),
`sidebarBrandMarkSize` the glyph; fill and ink are sidebar-palette's. The
app name is a pick: `sidebarBrandNameRole` (default `initial` = `label`),
`sidebarBrandNameEmphasis` (default `bold`), `sidebarBrandNameFamily`
(`SIDEBAR_BRAND_NAME_PICK`).

Every default equals the value the sidebar had when these were hard-coded, so a
theme that leaves this group out paints the old sidebar pixel for pixel. The
padding and gap defaults are `var(--space-sm)`, so a density preset still moves
them. A theme that wants a different sidebar (the agent manager's Mist) sets
them in its own fragment.

Consumers read them through `app.css` utilities: `w-(--sidebar-panel-width)`
via the ui-kit `SidebarProvider` (which republishes it as `--sidebar-width`),
`h-sidebar-row`, `px-sidebar-row`, `size-sidebar-icon` and `gap-sidebar-icon`. The ui-kit `SidebarMenuButton` and the app-shell nav row
use them; a sidebar list that wants its own lead on the nav icon column (the
agent manager's conversation rows and view switcher) sizes it with the same
`size-sidebar-icon` / `gap-sidebar-icon`.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Sidebar metrics token group (panel width, nav row height, padding, icon size, icon gap, the section heads' case, tracking and type pick, and a nav row count's type pick and box — no type size: the nav label is the `label` role). Its customizer section is the `customizer` child.
- Web:
  - Contributes: `ThemeEngine.TokenGroup` "Sidebar Metrics"
  - Uses:
    - `primitives/css/script-var.defineScriptVar`
    - `ui/theme-engine.ThemeEngine`
  - Exports (values): `sidebarRowPadXVar`
- Core:
  - Uses:
    - `primitives/css/text.PICK_EMPHASES`
    - `primitives/css/text.PICK_FAMILIES`
    - `primitives/css/text.PICK_RUNGS`
    - `primitives/css/text.PickRung`
    - `primitives/css/text.RolePart`
    - `ui/theme-engine.defineTokenGroup`
    - `ui/theme-engine/token-var-name.tokenVarName`
  - Exports (types): `SidebarMetricsTokenValues`
  - Exports (values):
    - `SIDEBAR_BRAND_NAME_PICK`
    - `SIDEBAR_COUNT_ATTENTION_PICK`
    - `SIDEBAR_COUNT_PICK`
    - `SIDEBAR_HEADING_PICKS`
    - `sidebarMetricsGroup`
- Cross-plugin:
  - Uses tokens:
    - `ui/tokens/density --chrome-bar-h`
    - `ui/tokens/density --chrome-pad-x`
    - `ui/tokens/density --control-height-md`
    - `ui/tokens/density --control-pad-md`
    - `ui/tokens/density --space-2xs`
    - `ui/tokens/density --space-sm`
    - `ui/tokens/shape --radius-control`
  - Tokens used by:
    - `apps-core/app-launcher`
    - `apps/file-explorer/places`
    - `apps/mail/threads`
    - `apps/pages/content-search`
    - `apps/pages/shell`
    - `conversations/conversation-ui/item`
    - `conversations/runtime-sdk`
    - `primitives/app-shell`
    - `primitives/app-shell/nav-count`
    - `primitives/css/row`
    - `primitives/css/ui-kit`
    - `primitives/data-view/view-core`
    - `reorder/node-types/header`
    - `ui/sidebar-framing/floating`
    - `ui/sidebar-framing/flush`
    - `ui/sidebar-framing/inset`
  - Imported by:
    - `apps-core/app-launcher`
    - `apps/agent-manager/shell`
    - `apps/file-explorer/shell`
    - `apps/jukebox/shell`
    - `apps/mail/shell`
    - `apps/pages/content-search`
    - `apps/pages/shell`
    - `primitives/app-shell`
    - `primitives/app-shell/nav-count`
    - `reorder/node-types/header`
    - `ui/tokens/sidebar-metrics/customizer`
- Sub-plugins:
  - **`customizer`** — Customizer section for the sidebar metrics token group.

<!-- AUTOGENERATED:END -->
