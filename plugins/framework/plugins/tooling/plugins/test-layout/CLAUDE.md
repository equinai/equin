# test-layout

Owns the split between co-located suites (`bun:test`) and DOM suites (`bun:dom`) as data (`core/`) and enforces it
(`check/index.ts`, id `test-layout:runner-split`). One plugin, so the constants
and their enforcement cannot separate.

| lives at | runner | scoped by |
| --- | --- | --- |
| `*.test.ts(x)` next to its source | `bun test` | `bunfig.toml` → `pathIgnorePatterns = ["**/web/__tests__/**"]` |
| `plugins/<…>/web/__tests__/*.test.ts(x)` | `bun test --parallel` with jsdom (`bun:dom`) | the files `./equin test` names, under `test/bunfig.dom.toml` |

vitest ran the DOM suites before and is still installed: `DOM_TEST_RUNNER`
(`core/`) is the one line that switches back, and `vitest.config.ts`'s `include`
stays the complement of the bun ignore until vitest is removed. The suites still
import from `"vitest"`: `bun test` answers that name itself.

**The two globs must stay exact complements.** The bun ignore is deliberately
`**/web/__tests__/**` and not the looser `**/__tests__/**`: under the loose
glob a stray `core/__tests__/foo.test.ts` is ignored by bun and unmatched by
vitest's `plugins/`-anchored include — in neither runner's scope, silently never
run. Rule **c** rejects it instead.

They are also **not** each other's negation: the ignore is unanchored, the
include is anchored at `plugins/`, so `cli/web/__tests__/x.test.ts` is excluded
by both. Hence `isBunTestPath` is written out rather than derived as
`!isDomTestPath`, and `partitionTestPaths` returns an `orphan` bucket rather
than folding leftovers into `bun` — a green run for tests that never executed is
the exact failure this plugin prevents.

## The DOM suites' setup under `bun test`

`test/bunfig.dom.toml` (jsdom, for these suites only — a co-located suite still
has no DOM), its preload `test/bun-dom-preload.ts` (the aliases and asset imports
`vitest.config.ts` declares too, a `reportError` that reaches `window`'s `error`
listeners, which Bun's own does not, and the lines a run follows its workers by),
then `test/setup.ts`. How they are run: `cli/test` CLAUDE.md.

What differs under Bun, for whoever writes one:

- Testing Library registers its automatic `afterEach(cleanup)` (Bun has a global
  `afterEach`, vitest here has none), and after-hooks run last-registered first.
  A file whose `afterEach` removes a browser global that an unmount still reads
  calls `cleanup()` itself, before removing it (`map`'s `use-locate.test.tsx`).
- The 5 s limit is a timer on the test's own loop: one long synchronous block
  runs past it and passes, while the same test with an `await` after it fails.
  A test near the limit is a flake under either runner — make it cheaper.

## No hand-built DOM in a bun:test file (rule e)

`bun test` has no DOM. A suite for a DOM-bound module therefore has exactly one
home — the plugin's `web/__tests__/`, where the DOM runner hands it jsdom, whole. Rule
**e** rejects the other move: installing `window` / `document` / `sessionStorage`
/ … on `globalThis` from a file bun:test runs (`core/fake-dom.ts` holds the name
set and the detector; `core/fake-dom.test.ts` its fixtures).

The ban is not tidiness. Runtime-agnostic code guards on
`typeof window === "undefined"` — a **presence** test — so a stub like
`window = { sessionStorage }` walks past every one of those guards and then
throws on the first member it does not carry, inside some module the suite is not
even about. Widening the stub only moves that edge; jsdom is already the complete
one. So: move the suite, never grow the stub.

The detector reads `maskSource`d text, so an install inside a comment or a string
is not code and is not reported — which is what lets `core/fake-dom.test.ts`
spell out the banned idiom as fixtures without reporting itself.

## The jsdom clock is pinned (rule f)

Every DOM suite starts on a fixed instant — Monday 15 June 2026, local noon —
pinned in the shared setup `test/setup.ts`, which runs before the test module is
evaluated, so module-scope `new Date()` constants are pinned too. A jsdom test
must not be able to depend on the day it runs on: such a suite is green for a
month and red the next, for everyone, with nothing in the diff to blame.

Only `Date` is faked and it still ticks (`shouldAdvanceTime`) — timers,
`waitFor`, real async and React's scheduling are untouched. The origin is pinned,
not the flow of time. It goes through `vi.useFakeTimers` and not a bare
`vi.setSystemTime`, because the latter swaps in a `Date` subclass with no
`Symbol.hasInstance`, and every `Date` built before the swap then stops being
`instanceof Date`.

The pin is a **floor**. A suite asserting on "today" (`aria-current="date"`, the
Today/Tomorrow presets) still pins its own instant with `vi.setSystemTime(...)`,
as `date-picker`'s `calendar-grid.test.tsx` does; a file installing its own fake
timers overrides the shared pin entirely.

Rule **f** keeps the pin from being deleted: the setup file exists and still
contains `vi.setSystemTime(TEST_NOW)` — the same comment-stripped substring
assert as **d**, so it guards the statement and not the prose explaining it.

## The jsdom locale and timezone are pinned (rule g)

Every jsdom worker runs in locale `en-US` and timezone `UTC`. Code that formats
with the default locale (`toLocaleDateString(undefined, …)`) is right in the app,
where it follows the viewer. Without the pin, a test of that code passes or fails
depending on who runs it. `LANG=C.UTF-8`, the norm in agent sessions and CI,
resolves the ICU root locale `und` and renders `M06 17` where a laptop renders
`Jun 17`. The timezone rides along because the pinned clock is "local noon".

The pin cannot live beside the clock. A process reads its default locale once,
when it starts, so assigning `process.env.LC_ALL` in the setup file changes
nothing. `./equin test` starts the bun workers with it (`cli/dom-bun.ts`, from
the constants in `core/`). For vitest it lives in `vitest.config.ts`, as
`test.env`: vitest starts every fork with that as its environment. `pool: "forks"` is named explicitly,
because a `threads` worker shares the parent process, whose locale was fixed
before the config was read. The setup file then asserts the pin arrived, and
throws before any suite runs if it did not.

Rule **g** keeps vitest's pin from being deleted. `vitest.config.ts` must still
contain the `pool`, `LC_ALL` and `TZ` directives (the values are in `core/`),
checked with the same comment-stripped substring assert as **d** and **f**.

**Why a check, not a lint rule.** Rule files are dual-loaded under jiti, which
cannot resolve `@plugins/*` — a rule could not import `core/` and would have to
duplicate the two literals plus add an in-sync check to keep the copies honest.
Rule **d** (the config files still contain the literals; each failure message
names the *other* file) is out of ESLint's reach anyway, and it is the
load-bearing one: a–c guard today's files, while **d**, **f** and **g** stop the fixes
themselves from being quietly deleted later. Rule **d** strips comments before
the substring assert — both config files explain the pair in a comment that
quotes the literal, so a whole-file `includes` would keep passing after the live
directive was deleted.

The check is **not** `inputKeyed` — it discovers files via `git ls-files` and
reads the two config files directly, so its reads bypass the recording
`FileSystemView` and an input-keyed PASS could go stale.

## A partial fake is never registered whole (`no-registered-partial-fake`)

`{ … } as unknown as T` tells the checker to stop checking that the object is
a `T`. Handed to a registration call (`X.define` / `X.provide` / `X.register`,
`registerX` / `installX` / `provideX`) it lands in a registry every later
reader trusts to be whole, and a missing member surfaces as
`x.member is not a function` in someone else's code: `turns-stop-typed.test.ts`
registered a `ConversationRuntime` with no `subscribe`, and the next suite to
read the runtime registry crashed on it. The lint rule
`test-layout/no-registered-partial-fake` reports the double cast of an object
literal there — directly or through the `const` it initialises.

Write the fake whole (`{ … } satisfies T`), or with `partialFake<T>(name,
members)` (`@plugins/framework/plugins/tooling/plugins/test-layout/core/testing`):
`members` is type-checked as `Partial<T>`, and reading any member it lacks
throws naming the fake and the member. A double cast of a non-literal
(`t.db as unknown as Db`, a real object seen as another type) is not a fake and
stays valid. Each bun:test file also runs in a process of its own (`cli/test`),
so whatever a file registers can no longer reach another file at all.

## Asserting a rejection under bun:test

Awaited, as under vitest:

```ts
await expect(promise).rejects.toThrow("boom");      // or .toThrow(SomeError), .toBeInstanceOf(…)
await expect(promise).rejects.toMatchObject({ code: "E" });
await expect(promise).resolves.toBe(1);
```

Since bun 1.5 the `.rejects` / `.resolves` matchers return a promise, as under
jest and vitest: **`await` every one**. An un-awaited one is still asserted when
the test ends, but the lines after it run before it settles — a later
`expect(calls).toBe(1)` then reads the state from before the rejection. bun-types
types them `Promise<void>`, so `promise-safety/no-floating-promises` (enforced in
test files too) rejects the bare statement; the enclosing callback must be
`async`. (Up to bun 1.4 the matchers settled synchronously and returned
`undefined`, so the repo wrote them bare; bun 1.5 also made `toSatisfy` honour
the modifier.)

`expect` needs a real `Promise`: a lazy thenable (a drizzle query builder) is
not one — wrap it, `expect(Promise.resolve(db.update(t)…)).rejects…`.


<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: The canonical split between co-located and DOM test suites as data (core), enforced as the test-layout:runner-split check.
- Core:
  - Uses: `plugin-meta/parse-utils.maskSource`
  - Exports (types): `DomTestRunner`
  - Exports (values):
    - `BUN_TEST_IGNORE`
    - `bunDomExactArgs`
    - `bunTestExactArgs`
    - `DOM_TEST_BUN_PRELOAD`
    - `DOM_TEST_BUNFIG`
    - `DOM_TEST_CLOCK_PIN`
    - `DOM_TEST_INCLUDE`
    - `DOM_TEST_LC_ALL`
    - `DOM_TEST_LOCALE`
    - `DOM_TEST_POOL`
    - `DOM_TEST_RUNNER`
    - `DOM_TEST_SETUP_FILE`
    - `DOM_TEST_TIME_ZONE`
    - `domTestExactInclude`
    - `formatDomTestFiles`
    - `isBunTestPath`
    - `isDomTestPath`
    - `isTestFilePath`
    - `partitionTestPaths`
    - `TEST_FILE_GLOB`
- Cross-plugin:
  - Imported by:
    - `code-explorer/file-kind`
    - `framework/cli/test`
    - `framework/cli/test/digest`
- Exemptions:
  - Exempts itself from:
    - `marker-scan-safety/no-adhoc-marker-scan` — `check/index.ts` (sanctioned)
    - `check-thread-safety/no-blocking-check-work` — `check/index.ts` (debt)
    - `source-read-safety/no-text-source-read` — `check/index.ts`, `check/runner-split.scan.ts` (debt)
- Test helpers:
  - Core: `@plugins/framework/plugins/tooling/plugins/test-layout/core/testing`
    - `partialFake` — A fake of contract `T` that implements only the members a test reaches — the one sanctioned spelling of a partial fake (`test-layout/no-registered-partial-fake` rejects `{ … } as unknown as T` handed to a registry).
- Sub-plugins:
  - **`fixture-checkout`** [test helpers] — A whole checkout of the repo for tests that need one: leaseFixtureCheckout() hands a test a persistent clone at a stable path, reset to the caller's HEAD on every lease (git rewrites only the files…

<!-- AUTOGENERATED:END -->
