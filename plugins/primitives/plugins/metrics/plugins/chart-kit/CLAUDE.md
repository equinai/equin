# chart-kit

A hand-rolled SVG chart kit, ported from the metrics prototype
(`proto-1790501215-euqp`). It knows nothing about metrics. Its inputs are plain
data:

- `buckets: { short, label, partial? }[]` are the x positions.
- `series: { key, label, color?, values }[]` hold one value per bucket.
- `compare?: { label, values }` is the previous period.

`null` means not covered and is drawn as a gap, never as 0.

## Components (web)

- **`TimeChart`** takes `kind: area | line | stack | mirror | net`.
  - `mirror` takes exactly two series: the first grows up, the second down.
  - `net` takes one signed series.
  - `stack` values must be ≥ 0; a negative value throws.
  - A series of the wrong length throws.
  - `hideable` makes each legend entry a button that hides or shows its series:
    the scale and the stack total refit, the other series keep their colours.
  - The hover layer, the keyboard cursor and `onPick` are built in.
- **`ChartOrTable`** / **`ChartTable`** give the table twin. Rows run newest first and a click picks a bucket.
- **`Histogram`** takes `bins: { label, range, count, extra? }[]`.
- **`Sparkline`** draws a decorative trend with an end dot.
- **`ChartState`** shows loading, empty or error at the chart's height.
- **`Legend`** renders only for two or more series, a `split`'s members or a compare line.
- **`Heatmap`** takes `columns` (`{ key, label, hint? }`), `rows` (`{ key,
  head }` — the head is the caller's node, a link to the row) and `cell(row,
  column)` → `{ count, label, action? }`, plus an optional `legend` (its two
  ends' words). A cell is the map's own part, never a control: its height,
  corners, the gap between cells, the empty and fewest fills, the space above
  the legend and the row heads' width are the heatmap token group's
  ([`ui/tokens/heatmap`](../../../../../ui/plugins/tokens/plugins/heatmap/CLAUDE.md));
  its colour is `heatShade(count, max)` (core): from the fewest's fill to
  `chart-1`, in proportion to the count; zero is the empty fill.
  A cell with an `action` is a button (its
  spoken name `label: action.label`); one without is an image of its count.
  The map scrolls sideways under its 40rem floor.

## Rules the kit enforces

- **Mark specs** (from the dataviz skill):
  - Bars are at most 24px wide, with a 4px rounded data end and a square baseline (`offsetBarPath`).
  - Stacked segments have a 2px surface gap, and only the top segment is rounded. The gap shrinks on narrow columns and never takes more than half a segment, so a small value is still drawn, down to half a pixel.
  - Lines are 2px with round joins.
  - Markers have r = 4 and a 2px `--card` ring.
  - Areas are a 10% wash.
  - The grid is a 1px solid `--border` line.
- **Partial bucket:**
  - A bar is drawn at `fill-opacity` .45 and gets `data-partial`.
  - A line segment into the partial bucket is dashed `3 3`.
  - The tooltip and the table say "(so far)".
- **Colours:**
  - A chart with one series (a lone TimeChart series unless `split`, every Histogram, a
    Sparkline's dot) draws in the chart palette's first slot
    (`var(--chart-1)`, `ONE_SERIES`), the same on every chart — never the
    app's accent; a theme recolours it through the chart palette. Histogram takes
    no colour, and Sparkline only a `muted` flag.
  - Several series take `var(--categorical-N)` in fixed order and never cycle.
  - Past 10 series, the tail folds into "Other (k)" on slot 10 (`foldSeries`). A folded bucket with any `null` is `null`.
  - Pass `color` on a series to pin an entity's colour.
  - Pass `tone: "positive" | "negative"` on a series that is a good or a bad outcome (succeeded / failed, added / removed): it takes the `net` bars' status colours.
  - Chrome uses neutral and status tokens (`web/internal/tokens.ts`): `--border`, `--faint-foreground`, `--muted-foreground`, `--hover-fill`, `--card`, `--success`, `--destructive`.
  - Text never wears a series colour. A `KeyMark` beside the text carries identity.
- **Accessibility:**
  - The svg has `role="img"` and an `aria-label` taken from the required `label` prop.
  - The svg is focusable. Focus shows the newest bucket, ←/→/Home/End step, Enter/Space picks and Esc clears.
  - Every value is also in the table twin.
- **Width** comes from `useElementSize`. The svg renders only once it has been measured.

## Units (core `format.ts`)

`count | usd | seconds | percent | lines` (the same literal set as metrics'
`Unit`, redeclared so the kit does not depend on metrics). `percent` values
are **fractions** (0.42 reads 42%). `seconds` read as the largest unit
(42s, 12.5m, 3.5h, 1.5d). `null` reads `—`. A tooltip shows counts and dollars in
full (`formatExact`); the axis, tiles and table compact them. Counts tick in
whole numbers.

## Exhibits

`chart-kit/time-chart` (every kind, compare, partial bucket, a gap, the table
toggle, the three states), `chart-kit/histogram`, `chart-kit/sparkline` — on
fixed September data (`exhibits/internal/september-data.ts`). All three are
`isolatedExhibit`s in the `plugin-meta/exhibits` catalog: the kit takes plain
props and reads no slots, config or live data, and its colours are static
theme CSS, so they render on a bare page as well as in the app.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Hand-rolled SVG chart kit, knowing nothing about metrics: TimeChart (area / line / stack / mirror / net, a dashed compare line, gaps for null, partial buckets drawn lighter / dashed, hover + keyboard tooltip, onPick), Sparkline, Histogram, Heatmap (rows × columns of counts, its cells the heatmap token group's), the ChartTable twin, ChartOrTable and ChartState (loading / empty / error at chart height). A chart with one series draws in the chart palette's first slot (--chart-1); several series take --categorical-1…10 in fixed order, the tail folding into Other; chrome is neutral tokens.
- Web:
  - Uses:
    - `primitives/css/center.Center`
    - `primitives/css/cluster.Cluster`
    - `primitives/css/coords.Placed`
    - `primitives/css/fill.Fill`
    - `primitives/css/rigid.rigidClass`
    - `primitives/css/scroll.Scroll`
    - `primitives/css/spacing.Inset`
    - `primitives/css/spacing.Stack`
    - `primitives/css/surface.Surface`
    - `primitives/css/text.Text`
    - `primitives/css/ui-kit.Button`
    - `primitives/css/ui-kit.cn`
    - `primitives/css/ui-kit.ControlSizeProvider`
    - `primitives/css/ui-kit.WithTooltip`
    - `primitives/data-table.ColumnDef`
    - `primitives/data-table.DataTable`
    - `primitives/dom/element-size.useElementSize`
    - `primitives/loading.Loading`
  - Exports (types):
    - `ChartOrTableProps`
    - `ChartStateProps`
    - `ChartTableProps`
    - `HeatmapCell`
    - `HeatmapColumn`
    - `HeatmapProps`
    - `HeatmapRow`
    - `HistogramBin`
    - `HistogramProps`
    - `LegendProps`
    - `SparklineProps`
    - `TimeChartProps`
  - Exports (values):
    - `ChartOrTable`
    - `ChartState`
    - `ChartTable`
    - `Heatmap`
    - `Histogram`
    - `Legend`
    - `Sparkline`
    - `TimeChart`
- Cross-plugin:
  - Uses tokens: 21 vars — full list in [REFERENCE.md](./REFERENCE.md)
    - `ui/tokens/color-palette` ×7
    - `ui/tokens/heatmap` ×7
    - `ui/tokens/type-scale` ×4
    - `ui/tokens/shape` ×2
    - `ui/tokens/chart --chart-1`
  - Imported by:
    - `apps/deploy/analytics/dashboard`
    - `apps/home/usage-fields`
    - `apps/jukebox/explore`
    - `debug/health-monitor`
    - `debug/tests`
    - `primitives/metrics`
    - `stats/commits`
    - `stats/cost`
    - `stats/pushes`
    - `stats/scoreboard`
    - `stats/tasks`
- Core:
  - Exports (types):
    - `ChartBucket`
    - `ChartCompare`
    - `ChartSeries`
    - `ChartUnit`
    - `ChartValue`
    - `ColoredSeries`
    - `LinePaths`
    - `PlotPoint`
    - `TimeChartKind`
  - Exports (values):
    - `areaPath`
    - `assertChartShape`
    - `CATEGORICAL_SLOTS`
    - `categoricalColor`
    - `colorSeries`
    - `foldSeries`
    - `formatAxis`
    - `formatExact`
    - `formatSigned`
    - `formatValue`
    - `HEAT_EMPTY`
    - `HEAT_LOW`
    - `heatLegendSteps`
    - `heatShade`
    - `linearScale`
    - `linePaths`
    - `niceTicks`
    - `NO_VALUE`
    - `offsetBarPath`
    - `ONE_SERIES`
    - `stackSegments`
    - `stackTotal`
    - `TONE_COLOR`
    - `valueDomain`

<!-- AUTOGENERATED:END -->
