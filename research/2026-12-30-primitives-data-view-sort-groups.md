# DataView: "Sort groups"

## Context

A list can choose what its groups are, not how they are ordered. Decision D53 (option A):
every groupable list gets a "Sort groups" choice beside Group by — manual, alphabetical, by
number of items or another value the list totals. Each saved view keeps its choice; with
nothing chosen today's order stays; it must be right in lists served live in a window.

**Exception to "today's order stays":** D53 assumed Jukebox's genres follow the user's tag
order. They do not: `genre` is a text field, so its groups are alphabetical today. The user
asked for the tags' own order, so Jukebox declares that `genre` is hand-ordered, and its
default changes to the tag order. No other app declares it.

## What the user sees

Under Group by, a `Sort groups` section:

| Grouped by | Choices |
|---|---|
| a tag tree (or a field whose options the user arranged) | Manual · Alphabetical · Number of items · totals |
| an enum / ordinal | `<Field>` order · Alphabetical · Number of items · totals |
| plain text | Alphabetical · Number of items · totals |
| a number, a boolean | `<Field>` order · Number of items · totals |
| a date | no section: always chronological |

The chosen row carries a direction (A → Z, Most first…), except Manual. "None" stays last.

## The stored choice

```ts
type GroupSort =
  | { by: "field" | "label" | "count"; direction }
  | { by: "total"; fieldId; direction };
interface GroupByRule { fieldId; groupingId; sort?: GroupSort }
```

`direction` is `SortRule["direction"]`. Absent = the grouping's own order in the direction it
has today. It lives in `groupBy`, so saved views, drafts and per-view persistence follow.
Changing the granularity keeps it; changing the field drops it.

## What declares what

- `FieldGrouping.ownOrder(field)`: what the grouping's own bucket order is —
  `"manual" | "declared" | "value" | "time"`. Required, so a new grouping must say.
- `FieldDef.optionOrder: "manual"`: the options are listed as the user arranged them; the
  identity grouping then orders by option position. While those options load, the body loads.
- `FieldDef.total: true`: a group's sum of this number means something (plays, not a year).
  Durations are totals without saying it.

## Ordering

One pure resolver (`resolveGroupSort`) maps the stored rule and what the list offers to the
effective sort; one pure step (`sortSections`) orders sections among their siblings, before the
fold is applied. Both the flat views and the nested table use them.

Counts and totals are only offered over a whole set: rows held entirely in memory, or a live
source whose groups are server sections. A live date grouping (`prefix`, `buckets`) has no choice.

## Live lists

`useLive(collection, { groupBy, sum?, orderBy? })`: `sum` adds a number column's total to each
group, `orderBy` orders the groups by count or sum. Past the 100-group cap the groups listed are
then the first in the chosen order. For own/alphabetical order the largest 100 stay listed, as
today. Only the groups read changes: the rows' reads and keys do not.

Touches `live/core` (query, codec, serve-on), `query-resource` (compile-groups, union), the
external answers (jobs) and `live/web`. A grouping without the new options keeps its exact
params and SQL (goldens).

## Verification

Unit tests for the resolver, `sortSections`, the codec and the SQL; DOM tests for the control and
the live source; `./equin build`; browser run in Jukebox and one in-memory app, with keyboard and a
narrow width; independent Opus review; before/afters. No push.
