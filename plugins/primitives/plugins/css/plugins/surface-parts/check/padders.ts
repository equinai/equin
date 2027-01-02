// Which `@utility` blocks of a stylesheet pad on the inline axis, and which of
// those say nothing, on a side they pad, about the surface parts' step-out
// distances. Pure text in, names out.
//
// A block answers for a side in one of these ways:
//   - it RESETS: `--part-out-fill-<side>: 0px; --part-out-edge-<side>: 0px`
//     (a padder that is no region);
//   - it PUBLISHES ITS OWN PADDING (a part region written as a utility: the
//     menu body, `part-menu`; the control panel, `cp-panel`):
//     `--part-out-fill-<side>: 0px`, and
//     `--part-out-edge-<side>` is, to the letter, the value its
//     `padding-inline` gives that side. The distance published is the padding
//     applied, so it cannot name a number the box does not pad by;
//   - it PADS BACK what it stepped out by (the `edge` placement with its pad,
//     `part-at-edge-pad`): its padding on that side is exactly
//     `var(--part-out-edge-<side>)` and its margin exactly the negative of it,
//     so its content edge is where the region's was and the distances hold
//     for what is inside: it declares both `inherit` (never a number: an
//     element cannot redeclare what it reads, and `inherit` is what keeps a
//     reset worn by the same box from being the value it reads);
//   - its CHILDREN RESET (a control panel's row: it cancels the region's
//     inset by a distance it reads on itself, then pads by its own number, so
//     its content edge is not the region's and it cannot redeclare what it
//     reads): it declares both `inherit`, and the stylesheet holds a child
//     rule `:where(… .<name> …) > * { … }` that names the utility and resets
//     both distances of that side to `0px`;
//   - its CHILDREN ARE A REGION ON ITS PADDING (a strip, `part-at-edge-text`:
//     it steps out by the distance it reads on itself and pads by a distance
//     of its own, which its content box republishes): it declares both
//     `inherit`, its padding on that side is, to the letter,
//     `var(--part-strip-<side>)`, and the child rule that names it says
//     `--part-out-fill-<side>: 0px; --part-out-edge-<side>:
//     var(--part-strip-<side>)`. The distance the children read is the
//     padding the strip applied.

type Side = "start" | "end";
const SIDES: readonly Side[] = ["start", "end"];

/** `/* … *​/` comments removed, so prose about padding is not a declaration. */
function withoutComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

/** One rule block: its own declarations, nested blocks left out. */
interface Block {
  declarations: string;
}

/** Every `@utility <name> { … }`, as its own block followed by each nested one. */
function utilities(css: string): { name: string; blocks: Block[] }[] {
  const out: { name: string; blocks: Block[] }[] = [];
  const head = /@utility\s+([\w.-]+)\s*\{/g;
  let m: RegExpExecArray | null;
  while ((m = head.exec(css)) !== null) {
    const blocks: Block[] = [];
    // A stack of open blocks; text between braces belongs to the innermost.
    const open: Block[] = [{ declarations: "" }];
    let i = head.lastIndex;
    for (; i < css.length && open.length > 0; i++) {
      const ch = css[i]!;
      if (ch === "{") {
        // The selector text read so far is not a declaration of the parent.
        const parent = open[open.length - 1]!;
        const cut = parent.declarations.lastIndexOf(";") + 1;
        parent.declarations = parent.declarations.slice(0, cut);
        open.push({ declarations: "" });
      } else if (ch === "}") {
        blocks.push(open.pop()!);
      } else {
        open[open.length - 1]!.declarations += ch;
      }
    }
    out.push({ name: m[1]!, blocks });
    head.lastIndex = i;
  }
  return out;
}

/** A length that insets nothing (`0`, `0px`, …). */
function isZero(part: string): boolean {
  return /^0(px|rem|em)?$/.test(part);
}

/** A value split on top-level spaces (a `calc(a + b)` is one part). */
function parts(value: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of value.trim()) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (/\s/.test(ch) && depth === 0) {
      if (cur !== "") out.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur !== "") out.push(cur);
  return out;
}

/** The inline sides a block moves its content in on. Left is the start side:
 *  the stylesheet is written for left-to-right, like the parts. */
function paddedSides(block: Block): Set<Side> {
  const sides = new Set<Side>();
  for (const decl of block.declarations.split(";")) {
    const m =
      /^\s*padding(-inline(?:-start|-end)?|-left|-right)?\s*:\s*(.+?)\s*$/s.exec(
        decl,
      );
    if (m === null) continue;
    const prop = m[1] ?? "";
    const v = parts(m[2]!);
    // The start and end parts of each shorthand, by how many values it has.
    let start: string | undefined;
    let end: string | undefined;
    if (prop === "") {
      // padding: all | block inline | top inline bottom | top right bottom left
      end = v[1] ?? v[0];
      start = v[3] ?? end;
    } else if (prop === "-inline") {
      start = v[0];
      end = v[1] ?? v[0];
    } else if (prop === "-inline-start" || prop === "-left") start = v[0];
    else end = v[0];
    if (start !== undefined && !isZero(start)) sides.add("start");
    if (end !== undefined && !isZero(end)) sides.add("end");
  }
  return sides;
}

/** Whether a block declares `name` with one of `values`. */
function declares(block: Block, name: string, values: string[]): boolean {
  return block.declarations.split(";").some((decl) => {
    const i = decl.indexOf(":");
    if (i < 0) return false;
    return (
      decl.slice(0, i).trim() === name &&
      values.includes(
        decl
          .slice(i + 1)
          .trim()
          .replace(/\s+/g, " "),
      )
    );
  });
}

/** The start and end parts of a block's `<prop>-inline` declaration. */
function inlinePair(block: Block, prop: string): [string, string] | null {
  for (const decl of block.declarations.split(";")) {
    const i = decl.indexOf(":");
    if (i < 0 || decl.slice(0, i).trim() !== `${prop}-inline`) continue;
    const v = parts(decl.slice(i + 1).replace(/\s+/g, " "));
    if (v[0] === undefined) return null;
    return [v[0], v[1] ?? v[0]];
  }
  return null;
}

/** The value a block declares for `name`, spaces collapsed; null when it
 *  does not declare it (the last declaration wins, as in CSS). */
function declared(block: Block, name: string): string | null {
  let value: string | null = null;
  for (const decl of block.declarations.split(";")) {
    const i = decl.indexOf(":");
    if (i < 0 || decl.slice(0, i).trim() !== name) continue;
    value = decl
      .slice(i + 1)
      .trim()
      .replace(/\s+/g, " ");
  }
  return value;
}

/** Whether a block is a region that publishes, on a side, exactly the padding
 *  it applies there: its content edge is that far in from its own box. */
function publishesOwnPad(block: Block, side: Side): boolean {
  const i = side === "start" ? 0 : 1;
  // The pair, or that side's own longhand (a region on one side only: the
  // control panel's inline group, `cp-group`).
  const pad =
    inlinePair(block, "padding")?.[i] ??
    declared(block, `padding-inline-${side}`) ??
    undefined;
  return (
    pad !== undefined &&
    !isZero(pad) &&
    pad !== "inherit" &&
    declares(block, `--part-out-fill-${side}`, ["0px"]) &&
    declared(block, `--part-out-edge-${side}`) === pad &&
    // The inline pad is said once: no other declaration could override it
    // (`padding-block` says nothing about this axis).
    block.declarations
      .split(";")
      .filter((d) =>
        /^\s*padding(-inline(-start|-end)?|-left|-right)?\s*:/.test(d),
      ).length === 1
  );
}

/** Whether a block steps out to the region's edge on a side and pads back
 *  exactly that distance: its content edge did not move. */
function padsBackStepOut(block: Block, side: Side): boolean {
  const i = side === "start" ? 0 : 1;
  const out = `var(--part-out-edge-${side})`;
  return (
    declares(block, `--part-out-fill-${side}`, ["inherit"]) &&
    declares(block, `--part-out-edge-${side}`, ["inherit"]) &&
    inlinePair(block, "padding")?.[i] === out &&
    inlinePair(block, "margin")?.[i] === `calc(-1 * ${out})` &&
    // Each is said once: no other declaration could override the pad or the
    // step out on that side.
    ["padding", "margin"].every(
      (prop) =>
        block.declarations
          .split(";")
          .filter((d) => new RegExp(`^\\s*${prop}\\b[^:]*:`).test(d)).length ===
        1,
    )
  );
}

/** Whether a position is outside every block but `@layer` ones. */
function topLevel(css: string, at: number): boolean {
  const open: string[] = [];
  let head = "";
  for (let i = 0; i <= at && i < css.length; i++) {
    const ch = css[i]!;
    if (ch === "{") {
      open.push(head.trim());
      head = "";
    } else if (ch === "}") {
      open.pop();
      head = "";
    } else if (ch === ";") head = "";
    else head += ch;
  }
  return open.every((h) => /^@layer\b/.test(h));
}

/**
 * The class names named in a `:where(.a, .b) > * { … }` rule that declares a
 * side's fill distance `0px` and its edge distance `value(side)`.
 */
function childRules(
  css: string,
  value: (side: Side) => string,
): Record<Side, Set<string>> {
  const out: Record<Side, Set<string>> = { start: new Set(), end: new Set() };
  // The whole selector, at the start of a rule: no prefix that would scope
  // the reset to some hosts, and never nested under another selector.
  const rule = /(?:^|[{};])\s*:where\(([^)]*)\)\s*>\s*\*\s*\{([^{}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = rule.exec(css)) !== null) {
    // Inside an `@utility` (or any rule) it would apply under that class only.
    if (!topLevel(css, m.index)) continue;
    const names = m[1]!
      .split(",")
      .map((sel) => /^\s*\.([\w-]+)\s*$/.exec(sel)?.[1])
      .filter((name): name is string => name !== undefined);
    const block: Block = { declarations: m[2]! };
    for (const side of SIDES) {
      if (
        declares(block, `--part-out-fill-${side}`, ["0px"]) &&
        declares(block, `--part-out-edge-${side}`, [value(side)])
      )
        for (const name of names) out[side].add(name);
    }
  }
  return out;
}

/** The class names whose children reset a side's step-out distances. */
function childResets(css: string): Record<Side, Set<string>> {
  return childRules(css, () => "0px");
}

/** The class names whose children are told the strip's own padding is the
 *  distance to their region's edge on a side. */
function childStripRegions(css: string): Record<Side, Set<string>> {
  return childRules(css, (side) => `var(--part-strip-${side})`);
}

/** Whether a block resets or publishes the step-out distances of a side,
 *  leaves its content edge where the region's was, or has its children
 *  reset them (`resetByChildren`: the utility is named in such a rule). */
function answersFor(
  block: Block,
  side: Side,
  resetByChildren: boolean,
  stripRegion: boolean,
): boolean {
  const i = side === "start" ? 0 : 1;
  return (
    (stripRegion &&
      declares(block, `--part-out-fill-${side}`, ["inherit"]) &&
      declares(block, `--part-out-edge-${side}`, ["inherit"]) &&
      inlinePair(block, "padding")?.[i] === `var(--part-strip-${side})`) ||
    (declares(block, `--part-out-fill-${side}`, ["0px"]) &&
      declares(block, `--part-out-edge-${side}`, ["0px"])) ||
    publishesOwnPad(block, side) ||
    padsBackStepOut(block, side) ||
    (resetByChildren &&
      declares(block, `--part-out-fill-${side}`, ["inherit"]) &&
      declares(block, `--part-out-edge-${side}`, ["inherit"]))
  );
}

/**
 * The class names whose children are told nothing is owed on a side: named in
 * a top-level `:where(.a, .b) > * { … }` rule that declares that side's
 * `--part-owed-*` `0px`.
 */
function childOwedResets(css: string): Record<Side, Set<string>> {
  const out: Record<Side, Set<string>> = { start: new Set(), end: new Set() };
  const rule = /(?:^|[{};])\s*:where\(([^)]*)\)\s*>\s*\*\s*\{([^{}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = rule.exec(css)) !== null) {
    if (!topLevel(css, m.index)) continue;
    const names = m[1]!
      .split(",")
      .map((sel) => /^\s*\.([\w-]+)\s*$/.exec(sel)?.[1])
      .filter((name): name is string => name !== undefined);
    const block: Block = { declarations: m[2]! };
    for (const side of SIDES)
      if (declares(block, `--part-owed-${side}`, ["0px"]))
        for (const name of names) out[side].add(name);
  }
  return out;
}

/** The one way a stylesheet reads what is owed: unset (outside every surface)
 *  means the chrome pad of the theme scope the reader stands in. */
function owedRead(side: Side): string {
  return `var(--part-owed-${side}, var(--chrome-pad-x))`;
}

/**
 * The reads of what is owed that do not fall back to the chrome pad. What is
 * owed is unset outside every surface, so such a read pays nothing there (an
 * unset variable drops the whole declaration).
 */
export function owedReadsWithoutFloor(css: string): string[] {
  const code = withoutComments(css)
    .replace(/\s+/g, " ")
    .replace(/\( | (?=\))/g, (m) => m.trim());
  return [...code.matchAll(/var\(--part-owed-(start|end)\b/g)]
    .filter((m) => !code.startsWith(owedRead(m[1] as Side), m.index))
    .map((m) => code.slice(m.index, m.index + 60));
}

/**
 * Whether a block that pads a side says what is still OWED inside it on that
 * side (the inset nobody applied yet). One of:
 *   - nothing: `--part-owed-<side>: 0px` (a padder moved its content in, so a
 *     follower inside it must not pay the surface's inset on top; a region
 *     class says the same);
 *   - it pays what is owed (the `text` placement): its padding on that side
 *     is exactly the read of it (`owedRead`), on itself, and a child rule
 *     that names the utility says `0px` (`clearedByChildren`);
 *   - its content edge is the region's (`padsBackStepOut`): what was owed
 *     still is;
 *   - what was owed still is, said out loud: `--part-owed-<side>: inherit`.
 *     For a box whose padding is ROOM beside its content and not the inset (a
 *     band's room for the floating action bar, a hit area's room cancelled by
 *     a margin): the follower inside still pays.
 */
function answersOwedFor(
  block: Block,
  side: Side,
  clearedByChildren: boolean,
): boolean {
  const i = side === "start" ? 0 : 1;
  return (
    declares(block, `--part-owed-${side}`, ["0px", "inherit"]) ||
    padsBackStepOut(block, side) ||
    (clearedByChildren && inlinePair(block, "padding")?.[i] === owedRead(side))
  );
}

/** Whether a block moves its content in on the inline axis. */
function padsInline(block: Block): boolean {
  return paddedSides(block).size > 0;
}

/**
 * The `@utility` names holding a block that pads a side of the inline axis
 * without resetting or publishing that side's step-out distances IN THAT SAME
 * BLOCK: a padding in `&[data-inline] { … }` is answered for there, where it
 * applies.
 */
export function paddersWithoutReset(css: string): string[] {
  const code = withoutComments(css);
  const byChildren = childResets(code);
  const strips = childStripRegions(code);
  return utilities(code)
    .filter(({ name, blocks }) =>
      blocks.some((block) => {
        const padded = paddedSides(block);
        return SIDES.some(
          (side) =>
            padded.has(side) &&
            !answersFor(
              block,
              side,
              byChildren[side].has(name),
              strips[side].has(name),
            ),
        );
      }),
    )
    .map(({ name }) => name);
}

/**
 * The `@utility` names holding a block that pads a side of the inline axis
 * without saying, in that same block, what is still owed inside it on that
 * side (`answersOwedFor`).
 */
export function paddersWithoutOwed(css: string): string[] {
  const code = withoutComments(css);
  const cleared = childOwedResets(code);
  return utilities(code)
    .filter(({ name, blocks }) =>
      blocks.some((block) => {
        const padded = paddedSides(block);
        return SIDES.some(
          (side) =>
            padded.has(side) &&
            !answersOwedFor(block, side, cleared[side].has(name)),
        );
      }),
    )
    .map(({ name }) => name);
}

/** How many `@utility` blocks pad on the inline axis at all. */
export function padderCount(css: string): number {
  return utilities(withoutComments(css)).filter(({ blocks }) =>
    blocks.some(padsInline),
  ).length;
}
