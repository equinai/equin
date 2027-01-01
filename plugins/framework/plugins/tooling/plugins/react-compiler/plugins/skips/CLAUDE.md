# react-compiler/skips

When the React Compiler cannot compile a component or hook, it emits it
unchanged: no memoization, so every render of it re-renders its whole subtree.
It says so nowhere — the build passes, and the react-hooks lint rules run the
compiler with other options and report only some categories. Places' search
re-rendered ~1,000 components per keystroke through two such skips
(report-1795084621-fswh11).

## `react-compiler:no-silent-skips`

`check/index.ts` runs the compiler over every module the browser build
compiles (`web/`, `core/`, `shared/`, `exhibits/`; tests out of scope) with
**the build's own options** — read off react-compiler's `vite/index.ts`, the
one file the artifact builder reads, and with the same compiler version
(asserted: the build's and this plugin's `babel-plugin-react-compiler` must
resolve to one version). Every function it leaves uncompiled fails the check
unless the plugin owning the file declares it in its own `exempt/index.ts`:

```ts
{
  rule: "react-compiler:no-silent-skips",
  paths: ["web/components/x.tsx"],
  kind: "debt", task: "task-…", // or "sanctioned"
  reason: "…",
}
```

It is a fold check (`defineFoldCheck`): each file's skips are a record keyed by
its bytes and the scan module's closure (the compiler included), so a pass
after an edit compiles only the edited files; a compiler upgrade re-folds
all of them. An exemption that no longer matches fails the check too — remove
it when you fix the file.

What it reports, and the usual rewrite:

- **`Todo`** — syntax the compiler does not lower yet: `try/finally`, a `try`
  without `catch`, `??=`, `x++` on a variable a closure captures, a computed
  key in a destructure. Move the async body into a plain module-level
  function, spell `x = x ?? v`, use a local or a ref.
- **`Hooks`** — a hook carried as a value (`props.useX()`,
  `descriptor.useContributions()` — the `Hook<F>` pattern of
  `framework/hook-value`), a hook called in a lambda, or conditionally. The
  conditional case is a real bug (it found one in `auth`'s
  `ScopeGrantNotice`, a hook after an early return that `rules-of-hooks`
  missed through `Auth.ScopeRequirement.useContributions()`).
- **`Suppression`** — an `eslint-disable` of `react-hooks/exhaustive-deps` or
  `react-hooks/rules-of-hooks` makes the compiler skip the function holding
  it. **A block `/* eslint-disable … */` skips every function in the file,
  even with its `eslint-enable`**: the compiler (1.0.0) records the range
  before it reads the enable comment, so the range never closes. `pane.ts`
  lost 35 router hooks and `use-live.ts` 11 read hooks to one block each.
  Use `eslint-disable-next-line`. A memo listing a dep it never reads (a
  version signal) must stay uncompiled: the compiler infers deps from reads
  and would drop it — and `void dep;` does not help, it is dead code the
  compiler deletes (`pane.ts`'s `useRoute`).
- **`PreserveManualMemo`** — a hand-written `useMemo` / `useCallback` whose
  deps the compiler cannot keep. Drop it and let the compiler memoize.
- **`Refs`**, **`IncompatibleLibrary`**, **`Invariant`** — a ref read in
  render, a library the compiler refuses (`@tanstack/react-virtual`), a
  compiler internal error.

`"use no memo"` is an explicit opt-out written in the code, not a silent skip,
and is not reported.

### Miscompiles fail too, with no exemption

The same pass reads each compiled module's OUTPUT for a name bound out of
place: unbound (an implicit global), or read / written before its `let` /
`const` / `class` in the same function (a temporal-dead-zone throw) — when
the source had no such name. the DOM tests run uncompiled, so only the browser
would show it. babel-plugin-react-compiler 1.0.0 lowers a destructuring
ASSIGNMENT whose targets split across a memo scope, `({ a, b } = f())`, to
`({ a, b: t8 } = f()); b = t8;` with no `let t8`, so `t8` binds to a later
JSX temp and the render throws "Cannot access 't8' before initialization"
(AskUserQuestionToolView, report-1797359748-d0ee9d; fixed upstream in the
2026-05-07 experimental, not released). Rewrite it as a fresh
`const r = f()` and assign each variable. `check/miscompile.test.ts` pins the
repro and shows how to compile a file alone.

## What makes a compile slow

The check compiles each edited file, and so does every build of it. All but one
file took under 0.5 s on 2027-01-01; `data-view-body.tsx` held the check thread
2.4–3.6 s (report-1798673254-xz8jud), and still takes ~1.5 s of CPU in a fresh
process, more on a loaded machine: what is left is its size. Two things
multiply:

- **Size.** The compiler keeps a state of every value in the component at every
  basic block, and merges them where branches meet: blocks × values.
- **A loop in the component's body or a `useMemo` body.** `useMemo` bodies are
  inlined into the component, so a `for` in one is a loop of the component, and
  every block after it is analysed again. Three such memos cost
  `DataViewBodyInner` ~40% of its compile. In a large component, call a
  module-level function from the memo instead. An effect or a callback is not
  inlined: a loop there costs nothing extra.

## What a skip costs: `e2e/render-cost.ts`

A devtools hook installed before React counts, per commit, the components that
rendered and which of them re-rendered because their nearest rendering parent
was not compiled (a compiled component carries its memo cache on its fiber,
`updateQueue.memoCache`, so the split needs no source map). A component the
compiler compiled with nothing to memoize has no cache either, so the
"not compiled" side is an upper bound.

```bash
./equin run plugins/framework/plugins/tooling/plugins/react-compiler/plugins/skips/e2e/render-cost.ts \
  --path /agents/tasks --steps "wheel:1500|type:Search:ab" [--url http://equin.localhost:<port>]
```

Measured on main (2026-11-19), before this check: scrolling and searching the
task list, the reports list and a conversation, 0–3 % of the components
rendered came from a non-compiled parent; typing in a conversation's prompt,
~14 %, mostly a third-party editor component. The remaining skips are debt
(`./equin exempt list --rule react-compiler:no-silent-skips --debt`).

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: The React Compiler's skips made visible: the react-compiler:no-silent-skips check runs the compiler over every browser-built module with the build's own options and fails on each component or hook it leaves uncompiled, unless the owning plugin declares the file exempt; and render-cost.ts, an e2e that counts what a skip re-renders on a real interaction.

<!-- AUTOGENERATED:END -->
