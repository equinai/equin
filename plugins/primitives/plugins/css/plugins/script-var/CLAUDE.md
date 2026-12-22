# script-var

A CSS custom property that SCRIPT writes — imperatively (a drag, a scroll, a
resize observer) or through a React `style` object — is declared once with
its **reach**: who reads it. Plan: `research/2026-12-08-global-script-written-css-vars.md`.

## Why

Custom properties inherit. A write on an element restyles every element below
it, whether or not one of them reads the var. Written per frame on a
container, that is the whole container per frame:

- the Places phone sheet's `--sheet-offset`: ~16,600 elements restyled per
  touch move, frames of 117 ms at a 4× CPU throttle (1 element per move once
  non-inherited — `places-map/e2e/sheet-drag-perf.ts`);
- a floating panel's `--available-*`: ~63k per reposition (cut by hand in
  `ui-kit/web/theme/app.css`, `[data-overlay-panel] > *`, which stays for
  base-ui's own writes);
- the same family for attributes: `script-state` (`data-input-modality` on
  `<html>`).

## The API (`web/`)

```ts
const offset = defineScriptVar({ name: "--sheet-offset", reach: "self" });
offset.set(el, "12px");   offset.clear(el);   offset.read(el);
<div style={{ ...offset.style("12px"), color }} />

const tile = defineScriptVar({
  name: "--tile",
  reach: "subtree",
  why: "every tile of the grid sizes itself from it",
});

const slot = defineScriptVarFamily({
  prefix: "--slot-w-",
  reach: "subtree",
  why: "each cell of the row reads its slot's width",
});
slot.of(i).set(row, "80px");
```

- **`reach: "self"`** — only the element the var is written on reads it (its
  own `translate`, `height`). app.css declares it
  `@property --x { syntax: "*"; inherits: false; }` in its **SCRIPT-VARS
  block**, so a write restyles that element alone. Universal syntax and no
  initial value: unset, it is still the guaranteed-invalid value, so
  `var(--x, fallback)` reads as it did. Below `@property` (Firefox < 128,
  jsdom) it stays inherited — slower, never wrong.
  - **Static, never registered from script.** Registering a property
    (`CSS.registerProperty`) restyles the whole document. Registered at a
    var's first write, that was mid-gesture: the Places sheet's first drag
    restyled every element of the page (17,434 on the user's places; 1,560
    elements and 111–270 ms at a 4× CPU throttle on a smaller list). Declared
    in the boot stylesheet, it costs nothing.
  - Declaring a `self` var means adding its line to the block: the check's
    failure prints the exact block to paste.
- **Families are `subtree` only** (`defineScriptVarFamily` takes no other
  reach): a family's names are known at runtime, and a `self` var is
  declared by name.
- **`reach: "subtree"`** — descendants read it on purpose. Inherited; every
  write restyles the subtree. The `why` says who reads it. Written per frame
  on a big container, prefer writing it on the readers instead.
- No `name` getter: a raw write cannot be built from the handle.

## Enforcement

- `css-var-safety/no-raw-css-var-write` (lint,
  `framework/tooling/lint/css-var-safety`): `style.setProperty("--…")` /
  `removeProperty("--…")` (or a name the file cannot read), and a `"--…"` key
  in a JSX `style` object or a `CSSProperties`-typed object. Sanctioned
  exemptions only (`noDebt`): this plugin's handle, and writers of names they
  do not know.
- `script-var:declarations` (check, `check/`): every declaration's name, reach
  and `why` are literals, and each name is declared once in the repo — the
  reach belongs to the name page-wide (a `self` var's `@property` is
  global); no family is `self`; and app.css's SCRIPT-VARS block is exactly
  `scriptVarsCss` over the `self` names (`check/scan.ts`).

- `script-var:self-reads` (check, `check/self-reads.ts`): a `self` var is
  read only on the element it is written on. Anywhere else, because the var
  does not inherit, `var()` reads its fallback and the visual quietly stops
  (the lyrics-hud halo was written on the lane and read by the words below
  it). Refused:
  - a stylesheet rule reading it whose subject (last compound, nesting
    resolved) is a pseudo-element, or names no class / attribute / id / tag
    that an element it is written on carries literally;
  - a Tailwind class reading it under a variant that styles another element
    (`before:`, `*:`, `[&_.x]:`, `[&>li]:`);
  - a JSX element of the declaring module reading it without writing it
    (below the writer, or elsewhere);
  - an exported `self` handle, so every write stays in the declaring module.

  Each write is tied to the JSX element it lands on: `.style()` in the
  element's `style` (or in a const / function that `style` names), `.set()`
  on a ref that element takes (`ref={r}`, or a callback ref assigning
  `r.current`). Outside JSX, the element is the one a const was found by
  through a literal selector (`root.closest(".page")`). If a write can't be
  tied this way (today `--sheet-drag`, found by a computed `closest()`), the
  var's stylesheet rules are judged for pseudo-elements only.

  Rung 3 (a check), not rung 1: a stylesheet or class string names the var by
  its text, which the handle cannot reach. `@keyframes` reads are not judged,
  because the animated element is not named.

Not covered: static CSS and Tailwind arbitrary properties (`[--x:…]`) —
declarations, not script writes; a library's own writes (base-ui).

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Script-written CSS custom properties, declared with their reach: defineScriptVar({ name, reach: "self" }) is a var app.css declares non-inherited (its SCRIPT-VARS block: @property, syntax *, so var() fallbacks read as before — static, since registering one from script restyles the whole document) and a write restyles only its element; reach "subtree" keeps it inherited — descendants read it — with a written why. The handle sets, clears, reads and spreads it into a JSX style (style(value)); defineScriptVarFamily names a subtree family by prefix. The only spelling of a script write of a custom property (css-var-safety/no-raw-css-var-write); script-var:declarations keeps one literal declaration per name and the SCRIPT-VARS block in step with the self vars.
- Cross-plugin:
  - Imported by: 42 plugins — full list in [REFERENCE.md](./REFERENCE.md)
    - `apps` ×16
    - `primitives` ×16
    - `conversations` ×2
    - `ui` ×2
    - `apps-core`
    - `config_v2/auto-merge`
    - `hints`
    - `music/chord-box`
    - `page/editor`
    - `shell/toast`
- Exemptions:
  - Exempts itself from: `css-var-safety/no-raw-css-var-write` — `web/internal/script-var.ts` (sanctioned)
- Web:
  - Exports (types):
    - `CssVarName`
    - `ScriptVar`
    - `ScriptVarDeclaration`
    - `ScriptVarFamily`
    - `ScriptVarReach`
    - `ScriptVarValue`
  - Exports (values):
    - `defineScriptVar`
    - `defineScriptVarFamily`

<!-- AUTOGENERATED:END -->
